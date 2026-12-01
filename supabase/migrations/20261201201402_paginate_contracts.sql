create index operations_contract_page_idx on public.operations (tenant_id, created_at desc, id);

create function public.list_contract_page(
  p_tenant_id uuid, p_page integer, p_tab text, p_date_mode text, p_date text, p_search text
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
with params as (
  select
    lower(btrim(coalesce(p_search, ''))) as search,
    date_trunc('month', timezone('America/Sao_Paulo', now()))::date as current_month,
    case
      when p_date_mode = 'year' and p_date ~ '^[1-9][0-9]{3}$' then p_date
      when p_date_mode = 'month' and p_date ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])$' then p_date
      when p_date_mode = 'day' and p_date ~ '^[1-9][0-9]{3}-(0[1-9]|1[0-2])-(0[1-9]|[12][0-9]|3[01])$' then p_date
    end as date_key
),
base as materialized (
  select o.id, o.tenant_id, o.code, o.client_id, o.principal_amount, o.interest_percentage, o.status,
    o.duration_months, o.duration_indefinite, o.due_date, o.created_at,
    c.full_name, c.document_number, c.email, c.phone,
    o.status <> 'closed' and o.due_date < p.current_month + interval '1 month' as monthly
  from public.operations o
  left join public.clients c on c.id = o.client_id
  cross join params p
  where o.tenant_id = p_tenant_id
),
matching as materialized (
  select b.*
  from base b cross join params p
  where (p_tab = 'all' or (p_tab = 'monthly' and b.monthly) or b.status::text = p_tab)
    and (
      p.date_key is null
      or (b.status = 'closed' and exists (
        select 1 from public.contract_receipts r
        where r.operation_id = b.id
          and left(coalesce(r.payment_date::text, r.payment_month::text), case
            when p_date_mode = 'day' and r.payment_date is null then 7 else length(p.date_key) end)
          = left(p.date_key, case when p_date_mode = 'day' and r.payment_date is null then 7 else length(p.date_key) end)
      ))
      or (b.status <> 'closed' and (
        (p_date_mode = 'day' and b.due_date::text = p.date_key)
        or (p_date_mode = 'month' and left(b.due_date::text, 7) <= p.date_key)
        or (p_date_mode = 'year' and left(b.due_date::text, 4) <= p.date_key
          and (p.date_key <> left(p.current_month::text, 4) or left(b.due_date::text, 7) <= left(p.current_month::text, 7)))
      ))
    )
    and (p.search = '' or strpos(lower(concat_ws(' ',
      b.code, b.full_name, b.document_number, b.email, b.phone,
      'R$ ' || translate(to_char(b.principal_amount, 'FM999,999,999,990.00'), ',.', '.,'),
      b.due_date::text, trim_scale(coalesce(b.interest_percentage, 30))::text || '%',
      'R$ ' || translate(to_char(round(greatest(0, b.principal_amount - coalesce((
        select sum(r.principal_amount) from public.contract_receipts r where r.operation_id = b.id
      ), 0)) * coalesce(b.interest_percentage, 30) / 100, 2), 'FM999,999,999,990.00'), ',.', '.,'),
      case b.status when 'active' then 'Ativo' when 'paused' then 'Pausado'
        when 'overdue' then 'Inadimplente' when 'closed' then 'Encerrado' end,
      case when b.duration_indefinite then 'Tempo indeterminado' else coalesce(b.duration_months, 1)::text || 'x' end
    )), p.search) > 0)
),
pagination as (
  select count(*) as total,
    least(greatest(1, coalesce(p_page, 1)), greatest(1, ceil(count(*) / 5.0)))::int as page
  from matching
),
page_rows as (
  select m.* from matching m
  order by m.created_at desc, m.id
  limit 5 offset ((select page from pagination) - 1) * 5
)
select jsonb_build_object(
  'page', (select page from pagination),
  'total', (select total from pagination),
  'counts', (select jsonb_build_object(
    'all', count(*), 'monthly', count(*) filter (where monthly),
    'active', count(*) filter (where status = 'active'), 'paused', count(*) filter (where status = 'paused'),
    'overdue', count(*) filter (where status = 'overdue'), 'closed', count(*) filter (where status = 'closed')
  ) from base),
  'closed_paid_cents', case when p_tab = 'closed' then coalesce((
    select sum((r.interest_amount + r.principal_amount) * 100)
    from matching m join public.contract_receipts r on r.operation_id = m.id cross join params p
    where p.date_key is null or (
      left(coalesce(r.payment_date::text, r.payment_month::text), case
        when p_date_mode = 'day' and r.payment_date is null then 7 else length(p.date_key) end)
      = left(p.date_key, case when p_date_mode = 'day' and r.payment_date is null then 7 else length(p.date_key) end)
    )
  ), 0) else 0 end,
  'rows', (select coalesce(jsonb_agg(jsonb_build_object(
    'id', b.id, 'code', b.code, 'client_id', b.client_id, 'principal_amount', b.principal_amount,
    'interest_percentage', b.interest_percentage, 'status', b.status,
    'duration_months', b.duration_months, 'duration_indefinite', b.duration_indefinite, 'due_date', b.due_date,
    'clients', jsonb_build_object('full_name', b.full_name, 'document_number', b.document_number, 'email', b.email, 'phone', b.phone),
    'contract_receipts', (select coalesce(jsonb_agg(jsonb_build_object(
        'id', r.id, 'payment_month', r.payment_month, 'payment_date', r.payment_date, 'created_at', r.created_at,
        'kind', r.kind, 'interest_amount', r.interest_amount, 'principal_amount', r.principal_amount
      ) order by r.payment_date desc nulls last, r.created_at desc, r.id), '[]'::jsonb)
      from public.contract_receipts r where r.operation_id = b.id)
  ) order by b.created_at desc, b.id), '[]'::jsonb) from page_rows b)
);
$$;

revoke all on function public.list_contract_page(uuid, integer, text, text, text, text) from public, anon, authenticated;
grant execute on function public.list_contract_page(uuid, integer, text, text, text, text) to authenticated;
