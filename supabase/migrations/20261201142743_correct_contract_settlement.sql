alter table public.contract_receipts
  add column status_before_settlement public.operation_status;

create table private.contract_settlement_corrections (
  id uuid primary key,
  operation_id uuid not null,
  original_receipt_id uuid not null unique,
  actor_id uuid not null,
  original_receipt jsonb not null,
  replacement jsonb not null,
  created_at timestamptz not null default now()
);

create index contract_settlement_corrections_operation_idx
  on private.contract_settlement_corrections (operation_id);

alter table private.contract_settlement_corrections enable row level security;
revoke all on private.contract_settlement_corrections from public, anon, authenticated;

create or replace function private.protect_operation_closure()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if old.status = 'closed' then
    if not exists (
      select 1 from private.contract_settlement_corrections where operation_id = old.id
    ) or exists (
      select 1 from public.contract_receipts where operation_id = old.id and kind = 'settlement'
    ) then
      raise exception 'Corrija ou estorne a quitação para reabrir este contrato.';
    end if;
    return new;
  end if;

  update public.contract_receipts set status_before_settlement = old.status
  where operation_id = old.id and kind = 'settlement';
  if not found then
    raise exception 'Registre o pagamento total para encerrar o contrato.';
  end if;
  return new;
end;
$$;

create function private.prevent_replaying_corrected_settlement()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if exists (
    select 1 from private.contract_settlement_corrections
    where original_receipt_id = new.id
      or (new.payment_date is null and operation_id = new.operation_id)
  ) then
    raise exception 'Esta quitação já foi corrigida. Atualize a página.';
  end if;
  return new;
end;
$$;

revoke all on function private.prevent_replaying_corrected_settlement() from public, anon, authenticated;
create trigger contract_receipts_prevent_replay
  before insert on public.contract_receipts
  for each row execute function private.prevent_replaying_corrected_settlement();

create function private.correct_contract_settlement(
  p_operation_id uuid, p_receipt_id uuid, p_date date,
  p_principal numeric, p_interest numeric, p_request_id uuid
)
returns jsonb
language plpgsql
strict
security definer
set search_path = ''
as $$
declare
  contract public.operations%rowtype;
  settlement public.contract_receipts%rowtype;
  prior private.contract_settlement_corrections%rowtype;
  actor uuid := auth.uid();
  replacement jsonb := jsonb_build_object('date', p_date, 'principal', p_principal, 'interest', p_interest);
begin
  select o.* into contract
  from public.operations o
  join public.tenants t on t.id = o.tenant_id
  where o.id = p_operation_id and t.owner_id = actor
  for update of o;

  if not found then
    raise exception 'Contrato indisponível para corrigir pagamentos.';
  end if;

  select * into prior from private.contract_settlement_corrections where id = p_request_id;
  if found then
    if prior.operation_id <> contract.id or prior.original_receipt_id <> p_receipt_id or prior.replacement <> replacement then
      raise exception 'Esta correção já foi registrada com outros dados.';
    end if;
  else
    if p_principal < 0 or p_interest < 0 then
      raise exception 'Confira os valores da correção.';
    end if;
    select * into settlement from public.contract_receipts
    where id = p_receipt_id and operation_id = contract.id and kind = 'settlement';
    if not found or contract.status <> 'closed' then
      raise exception 'A quitação já foi alterada. Atualize a página.';
    end if;

    insert into private.contract_settlement_corrections (
      id, operation_id, original_receipt_id, actor_id, original_receipt, replacement
    )
    values (p_request_id, contract.id, settlement.id, actor, to_jsonb(settlement), replacement);

    delete from public.contract_receipts where id = settlement.id;
    contract.status := coalesce(settlement.status_before_settlement, 'active'::public.operation_status);
    update public.operations set status = contract.status, updated_at = now() where id = contract.id;

    if p_principal > 0 or p_interest > 0 then
      return private.record_contract_payment(contract.id, p_date, p_principal, p_interest, p_request_id);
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

create function public.correct_contract_settlement(
  p_operation_id uuid, p_receipt_id uuid, p_date date,
  p_principal numeric, p_interest numeric, p_request_id uuid
)
returns jsonb
language sql
strict
security invoker
set search_path = ''
return private.correct_contract_settlement(p_operation_id, p_receipt_id, p_date, p_principal, p_interest, p_request_id);

revoke all on function private.correct_contract_settlement(uuid, uuid, date, numeric, numeric, uuid) from public, anon, authenticated;
revoke all on function public.correct_contract_settlement(uuid, uuid, date, numeric, numeric, uuid) from public, anon, authenticated;
grant execute on function private.correct_contract_settlement(uuid, uuid, date, numeric, numeric, uuid) to authenticated;
grant execute on function public.correct_contract_settlement(uuid, uuid, date, numeric, numeric, uuid) to authenticated;
