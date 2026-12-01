create table private.initial_received_interest (
  operation_id uuid primary key references public.operations(id) on delete cascade,
  request jsonb not null
);

alter table private.initial_received_interest enable row level security;
revoke all on private.initial_received_interest from public, anon, authenticated;

create function private.register_initial_received_interest(
  p_saved jsonb, p_received_through date, p_settlement_date date, p_interest_paid numeric
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  contract public.operations%rowtype;
  original_request jsonb;
  requested jsonb := jsonb_build_object('through', p_received_through, 'settlement', p_settlement_date, 'interest', p_interest_paid);
  today date := timezone('America/Sao_Paulo', now())::date;
  monthly_interest numeric;
  months integer;
  payment jsonb;
begin
  select o.* into contract
  from public.operations o join public.tenants t on t.id = o.tenant_id
  where o.id = (p_saved ->> 'id')::uuid and t.owner_id = (select auth.uid())
  for update of o;
  if not found then
    raise exception 'Somente o proprietário da empresa pode registrar os juros retroativos.';
  end if;

  select request into original_request from private.initial_received_interest where operation_id = contract.id;
  if found then
    if original_request <> requested then
      raise exception 'Este contrato já tem um histórico inicial registrado.';
    end if;
  else
    if p_received_through is null or contract.due_date is null or p_received_through < contract.due_date
      or p_received_through > today or (p_settlement_date is not null and p_received_through > p_settlement_date) then
      raise exception 'Informe uma data para os juros entre o início do contrato e hoje ou a quitação.';
    end if;
    if p_interest_paid is null or p_interest_paid < 0 or (p_settlement_date is null and p_interest_paid <> 0) then
      raise exception 'Confira os juros pagos na quitação.';
    end if;
    if contract.status = 'closed' or exists (select 1 from public.contract_receipts where operation_id = contract.id) then
      raise exception 'Este contrato já possui pagamentos. Use a carteira para ajustar o histórico.';
    end if;

    monthly_interest := round(contract.principal_amount * contract.interest_percentage / 100, 2);
    months := (extract(year from p_received_through) - extract(year from contract.due_date)) * 12
       + extract(month from p_received_through) - extract(month from contract.due_date);
    if not contract.duration_indefinite then
      months := least(months, coalesce(contract.duration_months, 1));
    end if;

    insert into private.initial_received_interest (operation_id, request) values (contract.id, requested);

    if monthly_interest > 0 then
      insert into public.contract_receipts (
        operation_id, tenant_id, payment_month, payment_date, kind, interest_amount, principal_amount
      )
      select contract.id, contract.tenant_id, date_trunc('month', due_on)::date,
        due_on, 'payment', monthly_interest, 0
      from generate_series(1, months) as cycle(number)
      cross join lateral (
        select (contract.due_date + make_interval(months => cycle.number))::date as due_on
      ) as dates
      where due_on <= p_received_through;
    end if;

    if p_settlement_date is not null then
      payment := private.record_contract_payment(
        contract.id, p_settlement_date, contract.principal_amount, p_interest_paid, contract.id
      );
      if payment ->> 'status' is distinct from 'closed' then
        raise exception 'O pagamento informado não quitou o contrato.';
      end if;
      return p_saved || payment;
    end if;
  end if;

  return p_saved || jsonb_build_object(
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

create function public.create_agreement_with_received_interest(
  p_tenant_id uuid, p_operation_id uuid, p_client jsonb, p_agreement jsonb,
  p_received_through date, p_settlement_date date, p_interest_paid numeric
)
returns jsonb
language sql
security invoker
set search_path = ''
return private.register_initial_received_interest(
  public.create_agreement(p_tenant_id, p_operation_id, p_client, p_agreement),
  p_received_through, p_settlement_date, p_interest_paid
);

revoke all on function private.register_initial_received_interest(jsonb, date, date, numeric) from public, anon, authenticated;
revoke all on function public.create_agreement_with_received_interest(uuid, uuid, jsonb, jsonb, date, date, numeric) from public, anon, authenticated;
grant execute on function private.register_initial_received_interest(jsonb, date, date, numeric) to authenticated;
grant execute on function public.create_agreement_with_received_interest(uuid, uuid, jsonb, jsonb, date, date, numeric) to authenticated;
