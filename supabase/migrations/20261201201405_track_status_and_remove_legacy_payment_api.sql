create table public.operation_status_events (
  id bigint generated always as identity primary key,
  operation_id uuid not null references public.operations(id) on delete cascade,
  effective_date date not null,
  status public.operation_status not null
);

create index operation_status_events_lookup_idx
  on public.operation_status_events (operation_id, effective_date desc, id desc);

alter table public.operation_status_events enable row level security;
revoke all on public.operation_status_events from public, anon, authenticated;
grant select on public.operation_status_events to authenticated;
create policy "Read status history for visible contracts"
  on public.operation_status_events for select to authenticated
  using (exists (select 1 from public.operations o where o.id = operation_id));

insert into public.operation_status_events (operation_id, effective_date, status)
select id, timezone('America/Sao_Paulo', now())::date, status from public.operations;

create function private.capture_operation_status()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  today date := timezone('America/Sao_Paulo', now())::date;
begin
  if tg_op = 'INSERT' or old.status is distinct from new.status then
    insert into public.operation_status_events (operation_id, effective_date, status)
    values (
      new.id, case when tg_op = 'INSERT' then least(coalesce(new.due_date, today), today) else today end,
      new.status
    );
  end if;
  return new;
end;
$$;
revoke all on function private.capture_operation_status() from public, anon, authenticated;
create trigger operations_capture_status_history
  after insert or update of status on public.operations
  for each row execute function private.capture_operation_status();

revoke all on function public.record_contract_receipt(uuid, date, text) from public, anon, authenticated;
revoke all on function public.record_contract_receipt_amount(uuid, date, text, numeric) from public, anon, authenticated;
revoke all on function public.correct_contract_settlement(uuid, uuid, date, numeric, numeric, uuid) from public, anon, authenticated;
revoke all on function private.record_contract_receipt(uuid, date, text) from public, anon, authenticated;
revoke all on function private.record_contract_receipt_amount(uuid, date, text, numeric) from public, anon, authenticated;
revoke all on function private.correct_contract_settlement(uuid, uuid, date, numeric, numeric, uuid) from public, anon, authenticated;
