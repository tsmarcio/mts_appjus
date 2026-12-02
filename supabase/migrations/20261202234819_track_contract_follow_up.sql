alter table public.operations
  add column last_contacted_on date,
  add column follow_up_on date;
