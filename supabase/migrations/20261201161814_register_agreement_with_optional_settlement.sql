create function public.create_settled_agreement(
  p_tenant_id uuid, p_operation_id uuid, p_client jsonb, p_agreement jsonb,
  p_settlement_date date, p_interest_paid numeric
)
returns jsonb
language plpgsql
strict
security invoker
set search_path = ''
as $$
declare
  saved jsonb;
  payment jsonb;
  principal numeric := (p_agreement ->> 'principal_amount')::numeric;
begin
  if principal is null or principal <= 0 then
    raise exception 'Informe o valor do contrato para registrar a quitação.';
  end if;

  saved := public.create_agreement(p_tenant_id, p_operation_id, p_client, p_agreement);
  payment := public.record_contract_payment(p_operation_id, p_settlement_date, principal, p_interest_paid, p_operation_id);
  if payment ->> 'status' is distinct from 'closed' then
    raise exception 'O pagamento informado não quitou o contrato.';
  end if;
  return saved || payment;
end;
$$;

revoke all on function public.create_settled_agreement(uuid, uuid, jsonb, jsonb, date, numeric)
  from public, anon, authenticated;
grant execute on function public.create_settled_agreement(uuid, uuid, jsonb, jsonb, date, numeric)
  to authenticated;
