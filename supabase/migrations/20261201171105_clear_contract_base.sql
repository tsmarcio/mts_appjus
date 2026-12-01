create function private.clear_contract_base(p_tenant_id uuid, p_scope text)
returns jsonb
language plpgsql
strict
security definer
set search_path = ''
as $$
declare
  operation_ids uuid[];
  deleted_receipts integer;
  deleted_contracts integer;
  deleted_clients integer := 0;
begin
  if p_scope not in ('all', 'open') then
    raise exception 'Escolha qual base deseja apagar.';
  end if;

  perform 1
  from public.tenants t
  where t.id = p_tenant_id and t.owner_id = (select auth.uid())
  for update;
  if not found then
    raise exception 'Somente o proprietário da empresa pode apagar a base.';
  end if;

  select coalesce(array_agg(target.id), array[]::uuid[]) into operation_ids
  from (
    select o.id
    from public.operations o
    where o.tenant_id = p_tenant_id and (p_scope = 'all' or o.status <> 'closed')
    order by o.id
    for update
  ) as target;

  delete from private.contract_settlement_corrections c
  where c.operation_id = any(operation_ids)
    or (p_scope = 'all' and c.original_receipt ->> 'tenant_id' = p_tenant_id::text);

  delete from public.contract_receipts r
  where r.tenant_id = p_tenant_id and r.operation_id = any(operation_ids);
  get diagnostics deleted_receipts = row_count;

  delete from public.operations o
  where o.tenant_id = p_tenant_id and o.id = any(operation_ids);
  get diagnostics deleted_contracts = row_count;

  if p_scope = 'all' then
    delete from public.clients c where c.tenant_id = p_tenant_id;
    get diagnostics deleted_clients = row_count;
  end if;

  return jsonb_build_object(
    'contracts', deleted_contracts,
    'receipts', deleted_receipts,
    'clients', deleted_clients
  );
end;
$$;

create function public.clear_contract_base(p_tenant_id uuid, p_scope text)
returns jsonb
language sql
strict
security invoker
set search_path = ''
return private.clear_contract_base(p_tenant_id, p_scope);

revoke all on function private.clear_contract_base(uuid, text) from public, anon, authenticated;
revoke all on function public.clear_contract_base(uuid, text) from public, anon, authenticated;
grant execute on function private.clear_contract_base(uuid, text) to authenticated;
grant execute on function public.clear_contract_base(uuid, text) to authenticated;
