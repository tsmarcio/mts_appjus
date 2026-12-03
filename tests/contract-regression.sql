begin;
set local lock_timeout = '5s';

do $$
declare
  actor uuid := gen_random_uuid();
  tenant uuid := gen_random_uuid();
  other_tenant uuid := gen_random_uuid();
begin
  insert into auth.users (id) values (actor);
  insert into public.tenants (id, name, owner_id)
    values (tenant, 'Temporary regression tenant', actor), (other_tenant, 'Temporary separate tenant', actor);
  insert into public.tenant_members (tenant_id, user_id, role) values (tenant, actor, 'owner'), (other_tenant, actor, 'owner');
  perform set_config('request.jwt.claim.sub', actor::text, true);
  perform set_config('request.jwt.claims', jsonb_build_object('sub', actor, 'role', 'authenticated')::text, true);
  perform set_config('mts.regression_tenant', tenant::text, true);
  perform set_config('mts.regression_other', other_tenant::text, true);
end $$;

alter sequence public.operation_code_seq restart with 1000000;
set local role authenticated;

do $$
declare
  tenant uuid := current_setting('mts.regression_tenant')::uuid;
  other_tenant uuid := current_setting('mts.regression_other')::uuid;
  target uuid := gen_random_uuid();
  partial uuid := gen_random_uuid();
  settlement uuid := gen_random_uuid();
  closed_new uuid := gen_random_uuid();
  result jsonb;
  version timestamptz;
  terms jsonb := '{"principal_amount":1000,"status":"active","interest_percentage":30,"duration_indefinite":true,"due_date":"2025-01-01"}';
begin
  result := public.create_agreement(tenant, target, '{"full_name":"Regression target"}', terms);
  assert (result->>'id')::uuid = target, 'Agreement creation failed';

  result := public.record_contract_payment(target, '2025-02-01', 250, 50, partial);
  assert result->>'status' = 'active' and (result->'receipts'->0->>'principal_amount')::numeric = 250, 'Partial payment failed';

  result := public.record_contract_payment(target, '2025-03-01', 750, 25, settlement);
  assert result->>'status' = 'closed', 'Settlement failed';
  result := public.list_contract_page(tenant, 1, 'closed', 'month', '2025-03', '');
  assert (result->>'closed_paid_cents')::numeric = 77500 and jsonb_array_length(result->'rows') = 1, 'Filtered closed amounts failed';
  select updated_at into version from public.operations where id = target;
  begin
    perform public.update_agreement(tenant, target, version, '{"full_name":"Regression target"}', terms || '{"principal_amount":1100,"status":"closed"}');
    raise exception 'Expected closed balance guard' using errcode = 'XX000';
  exception when raise_exception then null;
  end;

  result := public.correct_contract_payment(target, settlement, '2025-03-01', 0, 0, gen_random_uuid());
  assert result->>'status' = 'active' and jsonb_array_length(result->'receipts') = 1, 'Reversal failed';
  assert (select count(*) from public.operation_status_events where operation_id = target) = 3, 'Status history failed';

  for i in 1..10 loop
    perform public.create_agreement(tenant, gen_random_uuid(), jsonb_build_object('full_name', 'Regression page ' || i), terms);
  end loop;
  perform public.create_agreement(other_tenant, gen_random_uuid(), '{"full_name":"Regression outside page"}', terms);

  result := public.list_contract_page(tenant, 2, 'all', 'all', '', '');
  assert (result->>'total')::int = 11 and jsonb_array_length(result->'rows') = 5, 'Second page failed';
  result := public.list_contract_page(tenant, 99, 'all', 'all', '', '');
  assert (result->>'page')::int = 3 and jsonb_array_length(result->'rows') = 1, 'Page clamp failed';
  result := public.list_contract_page(tenant, 1, 'active', 'month', '2025-01', 'regression target');
  assert (result->>'total')::int = 1 and (result->'rows'->0->>'id')::uuid = target, 'Search and date filter failed';
  assert (public.list_contract_page(tenant, 1, 'all', 'all', '', 'outside page')->>'total')::int = 0, 'Tenant filter failed';
  select updated_at into version from public.operations where id = target;
  perform public.update_agreement(tenant, target, version, '{"full_name":"Regression edited","address":"Rua Exemplo, 10"}',
    terms || '{"principal_amount":1100,"interest_percentage":40}');
  assert exists (select 1 from public.operations o join public.clients c on c.id = o.client_id
    where o.id = target and o.principal_amount = 1100 and o.interest_percentage = 40 and c.full_name = 'Regression edited'
      and c.address = 'Rua Exemplo, 10'), 'Agreement edit did not update both records';
  assert exists (select 1 from public.contract_receipts where id = partial and principal_amount = 250 and interest_amount = 50),
    'Agreement edit changed a receipt';
  begin
    perform public.update_agreement(tenant, target, version, '{"full_name":"Regression stale"}', terms);
    raise exception 'Expected stale edit guard' using errcode = 'XX000';
  exception when raise_exception then null;
  end;
  select updated_at into version from public.operations where id = target;
  begin
    perform public.update_agreement(tenant, target, version, '{"full_name":"Balance conflict"}', terms || '{"principal_amount":200}');
    raise exception 'Expected amount guard' using errcode = 'XX000';
  exception when raise_exception then null;
  end;
  assert exists (select 1 from public.operations o join public.clients c on c.id = o.client_id where o.id = target
    and c.full_name = 'Regression edited'), 'Rejected edit changed the client';
  update public.operations set last_contacted_on = '2025-02-01', follow_up_on = '2025-02-08' where id = target and tenant_id = tenant;
  assert exists (select 1 from public.operations where id = target and last_contacted_on = '2025-02-01' and follow_up_on = '2025-02-08'),
    'Contract contact dates were not persisted';

  select updated_at into version from public.operations where id = target;
  perform public.update_agreement(tenant,target,version,'{"full_name":"Regression edited"}',
    terms || '{"principal_amount":1100,"status":"paused","pause_reason":"Pausa combinada"}');
  result := public.list_contract_page(tenant,1,'paused','all','','');
  assert result->'rows'->0->>'pause_reason' = 'Pausa combinada', 'Pause reason did not follow status';
  begin
    perform public.set_agreement_unpaid_closure(tenant,target,'2025-01-15');
    raise exception 'Expected paid date guard' using errcode = 'XX000';
  exception when raise_exception then null;
  end;
  result := public.set_agreement_unpaid_closure(tenant,target,'2025-03-01');
  assert result->>'status' = 'closed' and result->>'closed_without_payment_on' = '2025-03-01', 'Zero closure failed';
  assert (select count(*) from public.contract_receipts where operation_id = target) = 1, 'Closure generated or deleted a receipt';
  assert exists (select 1 from public.operation_status_events where operation_id=target and status='closed' and effective_date='2025-03-01'),
    'Closure did not preserve its effective date';
  assert (public.set_agreement_unpaid_closure(tenant,target,null)->>'status') = 'active', 'Could not reopen zero closure';
  result := public.create_agreement_unpaid_closure(tenant,closed_new,'{"full_name":"Regression closed on creation"}',terms,'2025-03-01',null);
  assert result->>'status' = 'closed' and not exists(select 1 from public.contract_receipts where operation_id = closed_new),
    'New zero closure registered money';

  perform set_config('request.jwt.claim.sub', gen_random_uuid()::text, true);
  update public.operations set follow_up_on = null where id = target and tenant_id = tenant;
  assert not found, 'Unauthorized contact update';
  begin
    perform public.set_agreement_unpaid_closure(tenant,closed_new,null);
    raise exception 'Expected owner-only closure' using errcode = 'XX000';
  exception when raise_exception then null;
  end;
  begin
    perform public.update_agreement(tenant, target, version, '{"full_name":"Unauthorized edit"}', terms);
    raise exception 'Expected tenant guard' using errcode = 'XX000';
  exception when raise_exception then null;
  end;
  assert (public.list_contract_page(tenant, 1, 'all', 'all', '', '')->>'total')::int = 0, 'Unauthorized page read';
  assert not exists (select 1 from public.operation_status_events where operation_id = target), 'Unauthorized status history read';
end $$;

reset role;
rollback;
select true as contract_regression_passed;
