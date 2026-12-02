create function public.update_agreement(
  p_tenant_id uuid, p_operation_id uuid, p_updated_at timestamptz, p_client jsonb, p_agreement jsonb
)
returns jsonb
language plpgsql
strict
security invoker
set search_path = ''
as $$
declare
  contract public.operations%rowtype;
  new_principal numeric := (p_agreement->>'principal_amount')::numeric;
  new_rate numeric := (p_agreement->>'interest_percentage')::numeric;
  new_start date := (p_agreement->>'due_date')::date;
  new_status text := p_agreement->>'status';
  indefinite boolean := (p_agreement->>'duration_indefinite')::boolean;
  term integer := (p_agreement->>'duration_months')::integer;
  client_name text := nullif(btrim(p_client->>'full_name'), '');
  paid_principal numeric;
  first_payment date;
begin
  if not exists (
    select 1 from public.tenant_members
    where tenant_id = p_tenant_id and user_id = (select auth.uid()) and role in ('owner', 'admin', 'operator')
  ) then
    raise exception 'Contrato indisponível para edição.';
  end if;

  select * into contract
  from public.operations where id = p_operation_id and tenant_id = p_tenant_id
  for update;
  if not found then
    raise exception 'Contrato indisponível para edição.';
  end if;
  if contract.updated_at is distinct from p_updated_at then
    raise exception 'O contrato mudou desde que foi aberto. Cancele a edição e abra novamente.';
  end if;

  if client_name is null or new_start is null or new_principal is null
    or new_principal <= 0 or new_principal > 999999999999.99 or new_principal <> round(new_principal, 2)
    or new_rate is null or new_rate < 0 or new_rate > 100
    or new_status is null or new_status not in ('active', 'paused', 'overdue', 'closed')
    or indefinite is null or (not indefinite and (term is null or term not between 1 and 12)) then
    raise exception 'Confira o nome, o valor, a taxa, o prazo e a data inicial.';
  end if;
  if (contract.status = 'closed') <> (new_status = 'closed') then
    raise exception 'Use a carteira para registrar ou corrigir uma quitação.';
  end if;

  if new_principal is distinct from contract.principal_amount or new_start is distinct from contract.due_date then
    -- The receipts RLS permits the owner to verify balances and transaction dates.
    if not exists (select 1 from public.tenants where id = p_tenant_id and owner_id = (select auth.uid())) then
      raise exception 'Só o titular da base pode alterar o valor ou a data inicial.';
    end if;
    select coalesce(sum(principal_amount), 0),
      min(coalesce(payment_date, (payment_month + interval '1 month - 1 day')::date))
    into paid_principal, first_payment
    from public.contract_receipts where operation_id = contract.id and tenant_id = p_tenant_id;
    if new_principal is distinct from contract.principal_amount
      and ((contract.status = 'closed' and new_principal <> paid_principal)
        or (contract.status <> 'closed' and new_principal <= paid_principal)) then
      raise exception 'O novo valor conflita com abatimentos ou quitação. Corrija os pagamentos na carteira antes de alterar o valor.';
    end if;
    if new_start is distinct from contract.due_date and new_start > first_payment then
      raise exception 'A data inicial deve ser igual ou anterior ao primeiro pagamento registrado.';
    end if;
  end if;

  update public.clients set
    full_name = client_name,
    document_number = nullif(p_client->>'document_number', ''),
    document_digits = nullif(p_client->>'document_digits', ''),
    email = nullif(p_client->>'email', ''),
    email_domain = nullif(p_client->>'email_domain', ''),
    phone = nullif(p_client->>'phone', ''),
    phone_digits = nullif(p_client->>'phone_digits', ''),
    address = nullif(btrim(p_client->>'address'), '')
  where id = contract.client_id and tenant_id = p_tenant_id;
  if not found then
    raise exception 'Cadastro do cliente indisponível para edição.';
  end if;

  update public.operations set
    principal_amount = new_principal, interest_percentage = new_rate,
    due_date = new_start, duration_indefinite = indefinite,
    duration_months = case when indefinite then null else term end,
    risk = case when new_status = contract.status::text then contract.risk
      else (case new_status when 'overdue' then 'high' when 'paused' then 'medium' else 'low' end)::public.risk_level end,
    status = new_status::public.operation_status,
    updated_at = clock_timestamp()
  where id = contract.id and tenant_id = p_tenant_id
  returning * into contract;
  if not found then
    raise exception 'Contrato indisponível para edição.';
  end if;
  return jsonb_build_object('id', contract.id);
end;
$$;

revoke all on function public.update_agreement(uuid, uuid, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.update_agreement(uuid, uuid, timestamptz, jsonb, jsonb) to authenticated;
