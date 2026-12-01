alter table public.contract_receipts
  add column payment_date date,
  drop constraint contract_receipts_kind_check,
  drop constraint contract_receipts_check,
  drop constraint contract_receipts_operation_id_payment_month_kind_key,
  add constraint contract_receipts_kind_check check (
    (kind = 'interest' and payment_date is null and interest_amount > 0 and principal_amount = 0)
    or (kind = 'payment' and payment_date is not null and interest_amount + principal_amount > 0)
    or (kind = 'settlement' and (payment_date is null or principal_amount > 0))
  ),
  add constraint contract_receipts_matching_month check (
    payment_date is null or date_trunc('month', payment_date)::date = payment_month
  );

create unique index contract_receipts_legacy_interest_month
  on public.contract_receipts (operation_id, payment_month) where kind = 'interest';
create index contract_receipts_operation_month_idx
  on public.contract_receipts (operation_id, payment_month);

create function private.prevent_legacy_payment_after_split()
returns trigger language plpgsql set search_path = '' as $$
begin
  if exists (
    select 1 from public.contract_receipts where operation_id = new.operation_id and payment_date is not null
  ) then
    raise exception 'Atualize a página para registrar pagamentos neste contrato.';
  end if;
  return new;
end;
$$;

revoke all on function private.prevent_legacy_payment_after_split() from public, anon, authenticated;
create trigger contract_receipts_protect_split_balance
  before insert on public.contract_receipts
  for each row when (new.payment_date is null)
  execute function private.prevent_legacy_payment_after_split();

create function private.record_contract_payment(
  p_operation_id uuid, p_date date, p_principal numeric, p_interest numeric, p_request_id uuid
)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare
  contract public.operations%rowtype;
  previous public.contract_receipts%rowtype;
  closing public.contract_receipts%rowtype;
  remaining numeric;
  receipt_month date := date_trunc('month', p_date)::date;
  payment_kind text := 'payment';
begin
  if p_principal < 0 or p_interest < 0 or p_principal + p_interest <= 0
    or p_principal + p_interest > 999999999999.99
    or p_principal <> round(p_principal, 2) or p_interest <> round(p_interest, 2) then
    raise exception 'Informe um valor de pagamento válido.';
  end if;

  select o.* into contract
  from public.operations o
  join public.tenants t on t.id = o.tenant_id
  where o.id = p_operation_id and t.owner_id = (select auth.uid())
  for update of o;

  if not found then
    raise exception 'Contrato indisponível para registrar pagamentos.';
  end if;
  if contract.due_date is null or p_date < contract.due_date or p_date > timezone('America/Sao_Paulo', now())::date then
    raise exception 'Escolha uma data entre o início do contrato e hoje.';
  end if;

  select * into previous from public.contract_receipts where id = p_request_id;
  if found then
    if previous.operation_id <> p_operation_id or previous.payment_date is distinct from p_date
      or previous.principal_amount <> p_principal or previous.interest_amount <> p_interest then
      raise exception 'Este pagamento já foi registrado com outros dados.';
    end if;
  else
    if contract.status = 'closed' then
      select * into closing
      from public.contract_receipts where operation_id = contract.id and kind = 'settlement';
      if p_principal > 0 then
        raise exception 'Este contrato já está encerrado.';
      end if;
      if closing.id is null or p_date > coalesce(closing.payment_date, (closing.payment_month + interval '1 month - 1 day')::date) then
        raise exception 'Escolha uma data até a quitação do contrato.';
      end if;
    else
      select contract.principal_amount - coalesce(sum(r.principal_amount), 0) into remaining
      from public.contract_receipts r where r.operation_id = contract.id;
      if p_principal > remaining then
        raise exception 'O abatimento deve ser de até o valor do saldo.';
      end if;
      if p_principal > 0 and p_principal = remaining then
        if exists (
          select 1 from public.contract_receipts r where r.operation_id = contract.id
            and (r.payment_month > receipt_month or r.payment_date > p_date)
        ) then
          raise exception 'A quitação deve ocorrer na data do último pagamento ou depois.';
        end if;
        payment_kind := 'settlement';
      end if;
    end if;

    insert into public.contract_receipts (
      id, operation_id, tenant_id, payment_date, payment_month, kind, interest_amount, principal_amount
    )
    values (p_request_id, contract.id, contract.tenant_id, p_date, receipt_month, payment_kind, p_interest, p_principal);

    if payment_kind = 'settlement' then
      update public.operations set status = 'closed', updated_at = now() where id = contract.id;
      contract.status := 'closed';
    end if;
  end if;

  return jsonb_build_object(
    'status', contract.status,
    'receipts', (select coalesce(jsonb_agg(jsonb_build_object(
      'id', r.id, 'payment_month', r.payment_month, 'payment_date', r.payment_date,
      'created_at', r.created_at, 'kind', r.kind,
      'interest_amount', r.interest_amount, 'principal_amount', r.principal_amount
    ) order by r.payment_date desc nulls last, r.created_at desc, r.id), '[]'::jsonb)
      from public.contract_receipts r where r.operation_id = contract.id)
  );
end;
$$;

create function public.record_contract_payment(
  p_operation_id uuid, p_date date, p_principal numeric, p_interest numeric, p_request_id uuid
)
returns jsonb language sql strict security invoker set search_path = ''
return private.record_contract_payment(p_operation_id, p_date, p_principal, p_interest, p_request_id);

revoke all on function private.record_contract_payment(uuid, date, numeric, numeric, uuid) from public, anon, authenticated;
revoke all on function public.record_contract_payment(uuid, date, numeric, numeric, uuid) from public, anon, authenticated;
grant execute on function private.record_contract_payment(uuid, date, numeric, numeric, uuid) to authenticated;
grant execute on function public.record_contract_payment(uuid, date, numeric, numeric, uuid) to authenticated;
