create function private.remove_contract_with_history(p_tenant_id uuid, p_operation_id uuid)
returns boolean
language plpgsql
strict
security definer
set search_path = ''
as $$
declare
  selected_client uuid;
begin
  select o.client_id into selected_client
  from public.operations o join public.tenants t on t.id = o.tenant_id
  where o.id = p_operation_id and o.tenant_id = p_tenant_id and t.owner_id = (select auth.uid())
  for update of o;
  if not found then
    raise exception 'Contrato indisponível para exclusão nesta empresa.';
  end if;

  perform 1 from public.clients c where c.id = selected_client and c.tenant_id = p_tenant_id for update;
  delete from private.contract_settlement_corrections c where c.operation_id = p_operation_id;
  delete from public.contract_receipts r where r.operation_id = p_operation_id and r.tenant_id = p_tenant_id;
  delete from public.operations o where o.id = p_operation_id and o.tenant_id = p_tenant_id;
  delete from public.clients c where c.id = selected_client and c.tenant_id = p_tenant_id
    and not exists (select 1 from public.operations o where o.client_id = c.id);
  return true;
end;
$$;

create function public.remove_contract_with_history(p_tenant_id uuid, p_operation_id uuid)
returns boolean
language sql
strict
security invoker
set search_path = ''
return private.remove_contract_with_history(p_tenant_id, p_operation_id);

revoke all on function private.remove_contract_with_history(uuid, uuid) from public, anon, authenticated;
revoke all on function public.remove_contract_with_history(uuid, uuid) from public, anon, authenticated;
grant execute on function private.remove_contract_with_history(uuid, uuid) to authenticated;
grant execute on function public.remove_contract_with_history(uuid, uuid) to authenticated;
