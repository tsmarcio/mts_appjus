create sequence public.operation_code_seq;

select setval(
  'public.operation_code_seq',
  coalesce((select max(substring(code from 5)::bigint) from public.operations where code ~ '^MTS-[0-9]{1,15}$'), 0) + 1,
  false
);

revoke all on sequence public.operation_code_seq from public, anon, authenticated;
grant usage on sequence public.operation_code_seq to authenticated;

create function public.create_agreement(p_tenant_id uuid, p_operation_id uuid, p_client jsonb, p_agreement jsonb)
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
      interest_percentage, duration_indefinite, duration_months, due_date
    )
    values (
      p_operation_id, p_tenant_id, new_code, new_client_id, (p_agreement ->> 'principal_amount')::numeric,
      agreement_status::public.operation_status,
      (case when agreement_status = 'overdue' then 'high' else 'low' end)::public.risk_level,
      'Contrato', (p_agreement ->> 'interest_percentage')::numeric,
      (p_agreement ->> 'duration_indefinite')::boolean, (p_agreement ->> 'duration_months')::integer,
      (p_agreement ->> 'due_date')::date
    )
    on conflict (code) do nothing
    returning id into new_operation_id;
    exit when new_operation_id is not null;
  end loop;

  return jsonb_build_object('id', new_operation_id, 'client_id', new_client_id, 'code', new_code);
end;
$$;

revoke all on function public.create_agreement(uuid, uuid, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.create_agreement(uuid, uuid, jsonb, jsonb) to authenticated;
