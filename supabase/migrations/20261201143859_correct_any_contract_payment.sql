alter table public.contract_receipts
  drop constraint contract_receipts_kind_check,
  add constraint contract_receipts_kind_check check (
    (kind = 'interest' and payment_date is null and interest_amount > 0 and principal_amount = 0)
    or (kind = 'payment' and interest_amount + principal_amount > 0)
    or (kind = 'settlement' and (payment_date is null or principal_amount > 0))
  );

create function private.correct_contract_payment(
  p_operation_id uuid, p_receipt_id uuid, p_date date,
  p_principal numeric, p_interest numeric, p_request_id uuid
)
returns jsonb language plpgsql strict security definer set search_path = '' as $$
declare
  contract public.operations%rowtype;
  original public.contract_receipts%rowtype;
  closing public.contract_receipts%rowtype;
  prior private.contract_settlement_corrections%rowtype;
  actor uuid := auth.uid();
  replacement jsonb := jsonb_build_object('date', p_date, 'principal', p_principal, 'interest', p_interest);
  has_replacement boolean := p_principal > 0 or p_interest > 0;
  principal_after numeric;
  keeps_closure boolean;
  closes_contract boolean;
  replaces_existing boolean;
  receipt_month date := date_trunc('month', p_date)::date;
begin
  select o.* into contract
  from public.operations o join public.tenants t on t.id = o.tenant_id
  where o.id = p_operation_id and t.owner_id = actor
  for update of o;
  if not found then
    raise exception 'Contrato indisponível para corrigir pagamentos.';
  end if;

  select * into prior from private.contract_settlement_corrections where id = p_request_id;
  replaces_existing := not found;
  if not replaces_existing then
    if prior.operation_id <> contract.id or prior.original_receipt_id <> p_receipt_id or prior.replacement <> replacement then
      raise exception 'Esta correção já foi registrada com outros dados.';
    end if;
  else
    if p_principal < 0 or p_interest < 0 or p_principal + p_interest > 999999999999.99
      or p_principal <> round(p_principal, 2) or p_interest <> round(p_interest, 2) then
      raise exception 'Confira os valores da correção.';
    end if;
    if has_replacement and (contract.due_date is null or p_date < contract.due_date or p_date > timezone('America/Sao_Paulo', now())::date) then
      raise exception 'Escolha uma data entre o início do contrato e hoje.';
    end if;
    select * into original from public.contract_receipts where id = p_receipt_id and operation_id = contract.id;
    if not found then
      raise exception 'O pagamento já foi alterado. Atualize a página.';
    end if;
    select * into closing from public.contract_receipts where operation_id = contract.id and kind = 'settlement';
    select coalesce(sum(principal_amount), 0) + p_principal into principal_after
    from public.contract_receipts where operation_id = contract.id and id <> original.id;
    if principal_after > contract.principal_amount then
      raise exception 'O abatimento deve ser de até o valor do saldo.';
    end if;

    keeps_closure := closing.id is not null and closing.id <> original.id
      and (p_principal = original.principal_amount or principal_after = contract.principal_amount);
    closes_contract := not keeps_closure and p_principal > 0 and principal_after = contract.principal_amount;
    if has_replacement and keeps_closure
      and p_date > coalesce(closing.payment_date, (closing.payment_month + interval '1 month - 1 day')::date) then
      raise exception 'Escolha uma data até a quitação do contrato.';
    end if;
    if closes_contract and exists (
      select 1 from public.contract_receipts where operation_id = contract.id and id <> original.id
        and (payment_month > receipt_month or payment_date > p_date)
    ) then
      raise exception 'A quitação deve ocorrer na data do último pagamento ou depois.';
    end if;

    insert into private.contract_settlement_corrections (
      id, operation_id, original_receipt_id, actor_id, original_receipt, replacement
    )
    values (p_request_id, contract.id, original.id, actor, to_jsonb(original), replacement);
    delete from public.contract_receipts where id = original.id;

    if closing.id is not null and not keeps_closure then
      if closing.id <> original.id then
        update public.contract_receipts set kind = 'payment', status_before_settlement = null where id = closing.id;
      end if;
      contract.status := coalesce(closing.status_before_settlement, 'active'::public.operation_status);
      update public.operations set status = contract.status, updated_at = now() where id = contract.id;
    end if;

    if has_replacement then
      insert into public.contract_receipts (
        id, operation_id, tenant_id, payment_date, payment_month, kind, interest_amount, principal_amount
      )
      values (
        p_request_id, contract.id, contract.tenant_id, p_date, receipt_month,
        case when closes_contract then 'settlement' else 'payment' end, p_interest, p_principal
      );
    end if;
    if closes_contract then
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

create function public.correct_contract_payment(
  p_operation_id uuid, p_receipt_id uuid, p_date date,
  p_principal numeric, p_interest numeric, p_request_id uuid
)
returns jsonb language sql strict security invoker set search_path = ''
return private.correct_contract_payment(p_operation_id, p_receipt_id, p_date, p_principal, p_interest, p_request_id);

revoke all on function private.correct_contract_payment(uuid, uuid, date, numeric, numeric, uuid) from public, anon, authenticated;
revoke all on function public.correct_contract_payment(uuid, uuid, date, numeric, numeric, uuid) from public, anon, authenticated;
grant execute on function private.correct_contract_payment(uuid, uuid, date, numeric, numeric, uuid) to authenticated;
grant execute on function public.correct_contract_payment(uuid, uuid, date, numeric, numeric, uuid) to authenticated;
