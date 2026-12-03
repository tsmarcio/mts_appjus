alter table public.operations
  add column pause_reason text check (char_length(pause_reason) <= 300),
  add column closed_without_payment_on date,
  add constraint operations_unpaid_closure_status_check
    check (closed_without_payment_on is null or status = 'closed');

create or replace function private.protect_operation_closure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.closed_without_payment_on is distinct from new.closed_without_payment_on then
    if not exists (select 1 from public.tenants where id = old.tenant_id and owner_id = (select auth.uid())) then
      raise exception 'Somente o titular pode encerrar sem pagamento ou reativar esse contrato.';
    end if;
    if new.closed_without_payment_on is null then
      if new.status <> 'active' then raise exception 'Reative o contrato para desfazer o encerramento.'; end if;
      return new;
    end if;
    if old.status = 'closed' or new.status <> 'closed'
      or new.due_date is null or new.closed_without_payment_on < new.due_date
      or new.closed_without_payment_on > timezone('America/Sao_Paulo',now())::date then
      raise exception 'Escolha uma data de encerramento entre o início do contrato e hoje.';
    end if;
    if exists (
      select 1 from public.contract_receipts r where r.operation_id = old.id
        and (r.kind = 'settlement' or r.payment_date > new.closed_without_payment_on
          or r.payment_month > date_trunc('month',new.closed_without_payment_on)::date)
    ) then
      raise exception 'Escolha uma data igual ou posterior ao último pagamento registrado.';
    end if;
    return new;
  end if;

  if old.status = 'closed' then
    if not exists (
      select 1 from private.contract_settlement_corrections where operation_id = old.id
    ) or exists (
      select 1 from public.contract_receipts where operation_id = old.id and kind = 'settlement'
    ) then
      raise exception 'Corrija ou estorne a quitação para reabrir este contrato.';
    end if;
    return new;
  end if;

  update public.contract_receipts set status_before_settlement = old.status
  where operation_id = old.id and kind = 'settlement';
  if not found then
    raise exception 'Registre o pagamento total para encerrar o contrato.';
  end if;
  return new;
end;
$$;

drop trigger operations_keep_closed on public.operations;
create trigger operations_keep_closed
  before update of status, closed_without_payment_on on public.operations
  for each row when (
    (old.status is distinct from new.status and (old.status = 'closed' or new.status = 'closed'))
    or old.closed_without_payment_on is distinct from new.closed_without_payment_on
  )
  execute function private.protect_operation_closure();

create function private.check_unpaid_closure_receipt()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  closed_on date;
begin
  select closed_without_payment_on into closed_on from public.operations where id = new.operation_id;
  if closed_on is not null and (
    new.kind = 'settlement' or new.payment_date > closed_on
    or new.payment_month > date_trunc('month',closed_on)::date
  ) then
    raise exception 'Reative o contrato para registrar uma quitação ou um pagamento posterior ao encerramento.';
  end if;
  return new;
end;
$$;
revoke all on function private.check_unpaid_closure_receipt() from public, anon, authenticated;
create trigger contract_receipts_check_unpaid_closure
  before insert or update of operation_id, payment_date, payment_month, kind on public.contract_receipts
  for each row execute function private.check_unpaid_closure_receipt();

create or replace function private.capture_operation_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := timezone('America/Sao_Paulo', now())::date;
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    insert into public.operation_status_events (operation_id, effective_date, status)
    values (new.id,
      case when tg_op = 'INSERT' then least(coalesce(new.due_date,today),today)
        else coalesce(new.closed_without_payment_on,today) end,
      new.status);
  end if;
  return new;
end;
$$;

create or replace function public.create_agreement(p_tenant_id uuid, p_operation_id uuid, p_client jsonb, p_agreement jsonb)
returns jsonb
language plpgsql
strict
security invoker
set search_path = ''
as $$
declare
  existing public.operations%rowtype;
  new_client_id uuid;
  new_operation_id uuid;
  code_number text;
  new_code text;
  agreement_status text := p_agreement ->> 'status';
begin
  if agreement_status is null or agreement_status not in ('active', 'paused', 'overdue') then
    raise exception 'Selecione um status válido para o acordo.';
  end if;

  perform pg_advisory_xact_lock(hashtextextended(p_operation_id::text, 0));
  select * into existing from public.operations where id = p_operation_id and tenant_id = p_tenant_id;
  if found then
    return jsonb_build_object('id', existing.id, 'client_id', existing.client_id, 'code', existing.code);
  end if;

  insert into public.clients (
    tenant_id, full_name, document_number, document_digits, email_domain, email, phone_digits, phone, address
  )
  values (
    p_tenant_id, nullif(btrim(p_client ->> 'full_name'), ''),
    nullif(p_client ->> 'document_number', ''), nullif(p_client ->> 'document_digits', ''),
    nullif(p_client ->> 'email_domain', ''), nullif(p_client ->> 'email', ''),
    nullif(p_client ->> 'phone_digits', ''), nullif(p_client ->> 'phone', ''),
    nullif(btrim(p_client ->> 'address'), '')
  )
  returning id into new_client_id;

  loop
    code_number := nextval('public.operation_code_seq')::text;
    new_code := 'MTS-' || lpad(code_number, greatest(4, length(code_number)), '0');
    insert into public.operations (
      id, tenant_id, code, client_id, principal_amount, status, risk, guarantee_type,
      interest_percentage, duration_indefinite, duration_months, due_date, pause_reason
    )
    values (
      p_operation_id, p_tenant_id, new_code, new_client_id, (p_agreement ->> 'principal_amount')::numeric,
      agreement_status::public.operation_status,
      (case when agreement_status = 'overdue' then 'high' when agreement_status = 'paused' then 'medium' else 'low' end)::public.risk_level,
      'Contrato', (p_agreement ->> 'interest_percentage')::numeric,
      (p_agreement ->> 'duration_indefinite')::boolean, (p_agreement ->> 'duration_months')::integer,
      (p_agreement ->> 'due_date')::date, case when agreement_status='paused' then nullif(btrim(p_agreement->>'pause_reason'), '') end
    )
    on conflict do nothing
    returning id into new_operation_id;
    exit when new_operation_id is not null;

    -- Both a global code index and a per-tenant index can exist across installations.
    -- Retry a visible code collision only. An unrelated conflict must abort the transaction.
    if not exists (
      select 1 from public.operations where tenant_id = p_tenant_id and code = new_code
    ) then
      raise exception 'Não foi possível reservar um número para o acordo. Tente novamente.';
    end if;
  end loop;

  return jsonb_build_object('id', new_operation_id, 'client_id', new_client_id, 'code', new_code);
end;
$$;

create or replace function public.update_agreement(
  p_tenant_id uuid, p_operation_id uuid, p_updated_at timestamptz, p_client jsonb, p_agreement jsonb
)
returns jsonb
language plpgsql
strict
security invoker
set search_path = ''
as $$
declare
  contract public.operations%rowtype;
  new_principal numeric := (p_agreement->>'principal_amount')::numeric;
  new_rate numeric := (p_agreement->>'interest_percentage')::numeric;
  new_start date := (p_agreement->>'due_date')::date;
  new_status text := p_agreement->>'status';
  indefinite boolean := (p_agreement->>'duration_indefinite')::boolean;
  term integer := (p_agreement->>'duration_months')::integer;
  client_name text := nullif(btrim(p_client->>'full_name'), '');
  paid_principal numeric;
  first_payment date;
begin
  if not exists (
    select 1 from public.tenant_members
    where tenant_id = p_tenant_id and user_id = (select auth.uid()) and role in ('owner', 'admin', 'operator')
  ) then
    raise exception 'Contrato indisponível para edição.';
  end if;

  select * into contract
  from public.operations where id = p_operation_id and tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'Contrato indisponível para edição.';
  end if;
  if contract.updated_at is distinct from p_updated_at then
    raise exception 'O contrato mudou desde que foi aberto. Cancele a edição e abra novamente.';
  end if;

  if client_name is null or new_start is null or new_principal is null
    or new_principal <= 0 or new_principal > 999999999999.99 or new_principal <> round(new_principal, 2)
    or new_rate is null or new_rate < 0 or new_rate > 100
    or new_status is null or new_status not in ('active', 'paused', 'overdue', 'closed')
    or indefinite is null or (not indefinite and (term is null or term not between 1 and 12)) then
    raise exception 'Confira o nome, o valor, a taxa, o prazo e a data inicial.';
  end if;
  if (contract.status = 'closed') <> (new_status = 'closed') then
    raise exception 'Use a carteira para registrar ou corrigir uma quitação.';
  end if;

  if new_principal is distinct from contract.principal_amount or new_start is distinct from contract.due_date then
    -- The receipts RLS permits the owner to verify balances and transaction dates.
    if not exists (select 1 from public.tenants where id = p_tenant_id and owner_id = (select auth.uid())) then
      raise exception 'Só o titular da base pode alterar o valor ou a data inicial.';
    end if;
    select coalesce(sum(principal_amount), 0),
      min(coalesce(payment_date, (payment_month + interval '1 month - 1 day')::date))
    into paid_principal, first_payment
    from public.contract_receipts where operation_id = contract.id and tenant_id = p_tenant_id;
    if new_principal is distinct from contract.principal_amount
      and ((contract.status = 'closed' and new_principal <> paid_principal)
        or (contract.status <> 'closed' and new_principal <= paid_principal)) then
      raise exception 'O novo valor conflita com abatimentos ou quitação. Corrija os pagamentos na carteira antes de alterar o valor.';
    end if;
    if new_start is distinct from contract.due_date and new_start > first_payment then
      raise exception 'A data inicial deve ser igual ou anterior ao primeiro pagamento registrado.';
    end if;
  end if;

  update public.clients set
    full_name = client_name,
    document_number = nullif(p_client->>'document_number', ''),
    document_digits = nullif(p_client->>'document_digits', ''),
    email = nullif(p_client->>'email', ''),
    email_domain = nullif(p_client->>'email_domain', ''),
    phone = nullif(p_client->>'phone', ''),
    phone_digits = nullif(p_client->>'phone_digits', ''),
    address = nullif(btrim(p_client->>'address'), '')
  where id = contract.client_id and tenant_id = p_tenant_id;
  if not found then
    raise exception 'Cadastro do cliente indisponível para edição.';
  end if;

  update public.operations set
    principal_amount = new_principal, interest_percentage = new_rate,
    due_date = new_start, duration_indefinite = indefinite,
    duration_months = case when indefinite then null else term end,
    risk = case when new_status = contract.status::text then contract.risk
      else (case new_status when 'overdue' then 'high' when 'paused' then 'medium' else 'low' end)::public.risk_level end,
    status = new_status::public.operation_status,
    pause_reason = case when new_status='paused' then nullif(btrim(p_agreement->>'pause_reason'), '') end,
    updated_at = clock_timestamp()
  where id = contract.id and tenant_id = p_tenant_id
  returning * into contract;
  if not found then
    raise exception 'Contrato indisponível para edição.';
  end if;
  return jsonb_build_object('id', contract.id);
end;
$$;

revoke all on function public.update_agreement(uuid, uuid, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.update_agreement(uuid, uuid, timestamptz, jsonb, jsonb) to authenticated;

create or replace function public.list_contract_page(
  p_tenant_id uuid, p_page integer, p_tab text, p_date_mode text, p_date text, p_search text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
with params as (
  select
    lower(btrim(coalesce(p_search, ''))) as search,
    date_trunc('month', timezone('America/Sao_Paulo', now()))::date as current_month,
    case
      when p_date_mode = 'year' and p_date ~ '^[1-9][0-9]{3}$' then p_date
      when p_date_mode = 'month' and p_date ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then p_date
      when p_date_mode = 'day' and p_date ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then p_date
    end as date_key
),
base as materialized (
  select o.id, o.tenant_id, o.code, o.client_id, o.principal_amount, o.interest_percentage, o.status,
    o.duration_months, o.duration_indefinite, o.due_date, o.created_at, o.pause_reason, o.closed_without_payment_on,
    c.full_name, c.document_number, c.email, c.phone,
    o.status <> 'closed' and o.due_date < p.current_month + interval '1 month' as monthly
  from public.operations o
  left join public.clients c on c.id = o.client_id
  cross join params p
  where o.tenant_id = p_tenant_id
),
matching as materialized (
  select b.*
  from base b cross join params p
  where (p_tab = 'all' or (p_tab = 'monthly' and b.monthly) or b.status::text = p_tab)
    and (
      p.date_key is null
      or (b.status = 'closed' and exists (
        select 1 from public.contract_receipts r
        where r.operation_id = b.id
          and left(coalesce(r.payment_date::text, r.payment_month::text), case
            when p_date_mode = 'day' and r.payment_date is null then 7 else length(p.date_key) end)
          = left(p.date_key, case when p_date_mode = 'day' and r.payment_date is null then 7 else length(p.date_key) end)
      ))
      or (b.status <> 'closed' and (
        (p_date_mode = 'day' and b.due_date::text = p.date_key)
        or (p_date_mode = 'month' and left(b.due_date::text, 7) <= p.date_key)
        or (p_date_mode = 'year' and left(b.due_date::text, 4) <= p.date_key
          and (p.date_key <> left(p.current_month::text, 4) or left(b.due_date::text, 7) <= left(p.current_month::text, 7)))
      ))
    )
    and (p.search = '' or strpos(lower(concat_ws(' ',
      b.code, b.full_name, b.document_number, b.email, b.phone,
      'R$ ' || translate(to_char(b.principal_amount, 'FM999,999,999,990.00'), ',.', '.,'),
      b.due_date::text, trim_scale(coalesce(b.interest_percentage, 30))::text || '%',
      'R$ ' || translate(to_char(round(greatest(0, b.principal_amount - coalesce((
        select sum(r.principal_amount) from public.contract_receipts r where r.operation_id = b.id
      ), 0)) * coalesce(b.interest_percentage, 30) / 100, 2), 'FM999,999,999,990.00'), ',.', '.,'),
      case b.status when 'active' then 'Ativo' when 'paused' then 'Pausado'
        when 'overdue' then 'Inadimplente' when 'closed' then 'Encerrado' end,
      case when b.duration_indefinite then 'Tempo indeterminado' else coalesce(b.duration_months, 1)::text || 'x' end
    )), p.search) > 0)
),
pagination as (
  select count(*) as total,
    least(greatest(1, coalesce(p_page, 1)), greatest(1, ceil(count(*) / 5.0)))::int as page
  from matching
),
page_rows as (
  select m.* from matching m
  order by m.created_at desc, m.id
  limit 5 offset ((select page from pagination) - 1) * 5
)
select jsonb_build_object(
  'page', (select page from pagination),
  'total', (select total from pagination),
  'counts', (select jsonb_build_object(
    'all', count(*), 'monthly', count(*) filter (where monthly),
    'active', count(*) filter (where status = 'active'), 'paused', count(*) filter (where status = 'paused'),
    'overdue', count(*) filter (where status = 'overdue'), 'closed', count(*) filter (where status = 'closed')
  ) from base),
  'closed_paid_cents', case when p_tab = 'closed' then coalesce((
    select sum((r.interest_amount + r.principal_amount) * 100)
    from matching m join public.contract_receipts r on r.operation_id = m.id cross join params p
    where p.date_key is null or (
      left(coalesce(r.payment_date::text, r.payment_month::text), case
        when p_date_mode = 'day' and r.payment_date is null then 7 else length(p.date_key) end)
      = left(p.date_key, case when p_date_mode = 'day' and r.payment_date is null then 7 else length(p.date_key) end)
    )
  ), 0) else 0 end,
  'rows', (select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id, 'code', b.code, 'client_id', b.client_id, 'principal_amount', b.principal_amount,
    'interest_percentage', b.interest_percentage, 'status', b.status,
    'duration_months', b.duration_months, 'duration_indefinite', b.duration_indefinite, 'due_date', b.due_date,
    'pause_reason', b.pause_reason, 'closed_without_payment_on', b.closed_without_payment_on,
    'clients', jsonb_build_object('full_name', b.full_name, 'document_number', b.document_number, 'email', b.email, 'phone', b.phone),
    'contract_receipts', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'payment_month', r.payment_month, 'payment_date', r.payment_date, 'created_at', r.created_at,
        'kind', r.kind, 'interest_amount', r.interest_amount, 'principal_amount', r.principal_amount
      ) order by r.payment_date desc nulls last, r.created_at desc, r.id), '[]'::jsonb)
      from public.contract_receipts r where r.operation_id = b.id)
  ) order by b.created_at desc, b.id), '[]'::jsonb) from page_rows b)
);
$$;

revoke all on function public.list_contract_page(uuid, integer, text, text, text, text) from public, anon, authenticated;
grant execute on function public.list_contract_page(uuid, integer, text, text, text, text) to authenticated;

create function public.set_agreement_unpaid_closure(p_tenant_id uuid, p_operation_id uuid, p_closed_on date)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  contract public.operations%rowtype;
begin
  if not exists (select 1 from public.tenants where id=p_tenant_id and owner_id=(select auth.uid())) then
    raise exception 'Contrato indisponível para alterar o encerramento sem pagamento.';
  end if;
  select * into contract from public.operations where tenant_id=p_tenant_id and id=p_operation_id for update;
  if not found then raise exception 'Contrato indisponível para alterar o encerramento.'; end if;

  if p_closed_on is null then
    if contract.closed_without_payment_on is null and contract.status = 'closed' then
      raise exception 'Use a carteira para corrigir a quitação registrada.';
    end if;
    if contract.closed_without_payment_on is not null then
      update public.operations set status='active', risk='low', pause_reason=null, closed_without_payment_on=null, updated_at=clock_timestamp()
      where id=contract.id and tenant_id=p_tenant_id returning * into contract;
    end if;
  elsif contract.closed_without_payment_on is distinct from p_closed_on then
    update public.operations set status='closed', pause_reason=null, closed_without_payment_on=p_closed_on, updated_at=clock_timestamp()
    where id=contract.id and tenant_id=p_tenant_id returning * into contract;
  end if;

  return jsonb_build_object('id',contract.id,'status',contract.status,'closed_without_payment_on',contract.closed_without_payment_on);
end;
$$;

create function public.create_agreement_unpaid_closure(
  p_tenant_id uuid, p_operation_id uuid, p_client jsonb, p_agreement jsonb, p_closed_on date, p_received_through date
)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  saved jsonb;
begin
  if p_closed_on is null then raise exception 'Informe a data de encerramento.'; end if;
  if p_received_through is not null and p_received_through > p_closed_on then
    raise exception 'A data dos juros recebidos deve preceder ou coincidir com o encerramento.';
  end if;
  if p_received_through is not null then
    saved := public.create_agreement_with_received_interest(p_tenant_id,p_operation_id,p_client,p_agreement,p_received_through,null,0);
  else
    saved := public.create_agreement(p_tenant_id,p_operation_id,p_client,p_agreement);
  end if;
  return saved || public.set_agreement_unpaid_closure(p_tenant_id,p_operation_id,p_closed_on);
end;
$$;

revoke all on function public.set_agreement_unpaid_closure(uuid,uuid,date) from public, anon, authenticated;
revoke all on function public.create_agreement_unpaid_closure(uuid,uuid,jsonb,jsonb,date,date) from public, anon, authenticated;
grant execute on function public.set_agreement_unpaid_closure(uuid,uuid,date) to authenticated;
grant execute on function public.create_agreement_unpaid_closure(uuid,uuid,jsonb,jsonb,date,date) to authenticated;
