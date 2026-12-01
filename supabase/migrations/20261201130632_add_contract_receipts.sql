create unique index operations_id_tenant_id_key on public.operations (id, tenant_id);

create table public.contract_receipts (
  id uuid primary key default gen_random_uuid(),
  operation_id uuid not null,
  tenant_id uuid not null,
  payment_month date not null check (extract(day from payment_month) = 1),
  kind text not null check (kind in ('interest', 'settlement')),
  interest_amount numeric(14, 2) not null check (interest_amount >= 0),
  principal_amount numeric(14, 2) not null check (principal_amount >= 0),
  created_at timestamptz not null default now(),
  constraint contract_receipts_operation_fkey
    foreign key (operation_id, tenant_id) references public.operations (id, tenant_id) on delete restrict,
  unique (operation_id, payment_month, kind),
  check (kind = 'settlement' or (interest_amount > 0 and principal_amount = 0))
);

create unique index contract_receipts_one_settlement
  on public.contract_receipts (operation_id) where kind = 'settlement';
create index contract_receipts_tenant_month_idx
  on public.contract_receipts (tenant_id, payment_month);

alter table public.contract_receipts enable row level security;
revoke all on public.contract_receipts from public, anon, authenticated;
grant select on public.contract_receipts to authenticated;

create policy "Owners can read receipts in their base"
  on public.contract_receipts for select to authenticated
  using (
    tenant_id in (select id from public.tenants where owner_id = (select auth.uid()))
  );

create function private.protect_operation_closure()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if old.status = 'closed' then
    raise exception 'Um contrato encerrado não pode voltar a ficar ativo.';
  end if;
  if not exists (
    select 1 from public.contract_receipts
    where operation_id = old.id and kind = 'settlement'
  ) then
    raise exception 'Registre o pagamento total para encerrar o contrato.';
  end if;
  return new;
end;
$$;

revoke all on function private.protect_operation_closure() from public, anon, authenticated;

create trigger operations_keep_closed
  before update of status on public.operations
  for each row when (new.status is distinct from old.status and (old.status = 'closed' or new.status = 'closed'))
  execute function private.protect_operation_closure();

create function private.record_contract_receipt(p_operation_id uuid, p_month date, p_kind text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  contract public.operations%rowtype;
  closed_month date;
  month_interest numeric(14, 2);
  month_already_recorded boolean;
begin
  if p_kind is null or p_kind not in ('interest', 'settlement') then
    raise exception 'Selecione um tipo de recebimento válido.';
  end if;
  if p_month is null or extract(day from p_month) <> 1
    or p_month > date_trunc('month', timezone('America/Sao_Paulo', now()))::date then
    raise exception 'Escolha o mês atual ou um mês anterior.';
  end if;

  select o.* into contract
    from public.operations o
    join public.tenants t on t.id = o.tenant_id
    where o.id = p_operation_id and t.owner_id = (select auth.uid())
    for update of o;

  if not found then
    raise exception 'Contrato indisponível para registrar recebimentos.';
  end if;
  if contract.due_date is null or p_month < date_trunc('month', contract.due_date)::date then
    raise exception 'O mês do recebimento precisa ser igual ou posterior ao início do contrato.';
  end if;

  select r.payment_month into closed_month
    from public.contract_receipts r
    where r.operation_id = contract.id and r.kind = 'settlement';

  select exists (
    select 1 from public.contract_receipts r
    where r.operation_id = contract.id and r.payment_month = p_month
  ) into month_already_recorded;

  month_interest := round(contract.principal_amount * contract.interest_percentage / 100, 2);

  if p_kind = 'settlement' then
    if closed_month is not null and closed_month <> p_month then
      raise exception 'O pagamento total deste contrato já foi registrado.';
    end if;
    if closed_month is null then
      if exists (
        select 1 from public.contract_receipts r
        where r.operation_id = contract.id and r.payment_month > p_month
      ) then
        raise exception 'Escolha um mês de quitação que não seja anterior aos juros já registrados.';
      end if;

      insert into public.contract_receipts (operation_id, tenant_id, payment_month, kind, interest_amount, principal_amount)
      values (contract.id, contract.tenant_id, p_month, 'settlement',
        case when month_already_recorded then 0 else month_interest end, contract.principal_amount);

      update public.operations set status = 'closed', updated_at = now()
        where id = contract.id;
      contract.status := 'closed';
    end if;
  elsif not month_already_recorded then
    if closed_month is not null and p_month > closed_month then
      raise exception 'Registre juros somente até o mês da quitação.';
    end if;
    if month_interest <= 0 then
      raise exception 'Este contrato não tem juros mensais para registrar.';
    end if;

    insert into public.contract_receipts (operation_id, tenant_id, payment_month, kind, interest_amount, principal_amount)
    values (contract.id, contract.tenant_id, p_month, 'interest', month_interest, 0);
  end if;

  return jsonb_build_object(
    'status', contract.status,
    'receipts', (
      select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id,
        'payment_month', r.payment_month,
        'kind', r.kind,
        'interest_amount', r.interest_amount,
        'principal_amount', r.principal_amount
      ) order by r.payment_month desc, r.kind desc), '[]'::jsonb)
      from public.contract_receipts r
      where r.operation_id = contract.id
    )
  );
end;
$$;

revoke all on function private.record_contract_receipt(uuid, date, text) from public, anon, authenticated;
grant execute on function private.record_contract_receipt(uuid, date, text) to authenticated;

create function public.record_contract_receipt(p_operation_id uuid, p_month date, p_kind text)
returns jsonb
language sql
security invoker
set search_path = ''
return private.record_contract_receipt(p_operation_id, p_month, p_kind);

revoke all on function public.record_contract_receipt(uuid, date, text) from public, anon, authenticated;
grant execute on function public.record_contract_receipt(uuid, date, text) to authenticated;
