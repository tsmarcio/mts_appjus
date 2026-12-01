alter table public.clients
  add column address text
  constraint clients_address_length check (char_length(address) between 1 and 300);
