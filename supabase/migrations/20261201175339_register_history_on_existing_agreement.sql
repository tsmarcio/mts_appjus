create function private.register_existing_received_interest(
  p_operation_id uuid, p_start_date date, p_received_through date
)
returns jsonb
language plpgsql
strict
security definer
set search_path = ''
as $$
declare
  contract public.operations%rowtype;
  today date := timezone('America/Sao_Paulo', now())::date;
begin
  select o.* into contract
  from public.operations o join public.tenants t on t.id = o.tenant_id
  where o.id = p_operation_id and t.owner_id = (select auth.uid())
  for update of o;
  if not found then
    raise exception 'Contrato indisponível para registrar juros retroativos.';
  end if;
  if p_start_date >= p_received_through or p_received_through > today then
    raise exception 'Confira a data inicial e a data final dos recebimentos.';
  end if;
  if coalesce(contract.interest_percentage, 0) <= 0 or (p_start_date + interval '1 month')::date > p_received_through then
    raise exception 'Escolha um período com pelo menos um vencimento de juros.';
  end if;

  if contract.due_date is distinct from p_start_date then
    if contract.status = 'closed' or exists (
      select 1 from public.contract_receipts where operation_id = contract.id
    ) or exists (
      select 1 from private.initial_received_interest where operation_id = contract.id
    ) or exists (
      select 1 from private.contract_settlement_corrections where operation_id = contract.id
    ) then
      raise exception 'A data inicial só pode ser corrigida antes do primeiro pagamento.';
    end if;
    update public.operations set due_date = p_start_date, updated_at = now() where id = contract.id;
  end if;

  return private.register_initial_received_interest(
    jsonb_build_object('id', contract.id, 'start_date', p_start_date),
    p_received_through, null, 0
  );
end;
$$;

create function public.register_existing_received_interest(
  p_operation_id uuid, p_start_date date, p_received_through date
)
returns jsonb
language sql
strict
security invoker
set search_path = ''
return private.register_existing_received_interest(p_operation_id, p_start_date, p_received_through);

revoke all on function private.register_existing_received_interest(uuid, date, date) from public, anon, authenticated;
revoke all on function public.register_existing_received_interest(uuid, date, date) from public, anon, authenticated;
grant execute on function private.register_existing_received_interest(uuid, date, date) to authenticated;
grant execute on function public.register_existing_received_interest(uuid, date, date) to authenticated;
