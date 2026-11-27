-- Bank connections (Plaid Sandbox for now). Shapes follow docs/data-model.html.
--
-- connections:        one bank login per row (a Plaid Item).
-- connection_secrets: the Plaid access token, AES-256-GCM encrypted in server code
--                     (key in BANK_TOKEN_KEY). RLS on with NO policies, and no grants
--                     to signed-in users: only the server (service role) can read it.
-- bank_accounts:      accounts synced from a connection. Users can read theirs and
--                     change their settings (tier, purpose, card fields); balances
--                     come from the bank and only the server writes them.
-- bank_transactions:  synced transactions. Money is integer cents, positive = money in
--                     (Plaid's sign is flipped in the adapter). Only the server writes.
--
-- User ids are Clerk's ("sub" claim), as in profiles. The server sets user_id itself
-- when it inserts with the service role; the default covers signed-in inserts.

create table public.connections (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default (auth.jwt() ->> 'sub') references public.profiles (user_id) on delete cascade,
  provider text not null default 'plaid' check (provider in ('plaid', 'teller', 'csv')),
  provider_item_id text not null,
  institution_name text not null default '',
  status text not null default 'active' check (status in ('active', 'needs_reauth', 'error', 'disconnected')),
  sync_cursor text,
  last_synced_at timestamptz,
  last_error_code text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (provider, provider_item_id)
);
create index connections_user on public.connections (user_id);

create table public.connection_secrets (
  connection_id uuid primary key references public.connections (id) on delete cascade,
  user_id text not null references public.profiles (user_id) on delete cascade,
  access_token_ciphertext text not null, -- base64 of iv | auth tag | ciphertext
  created_at timestamptz not null default now(),
  rotated_at timestamptz
);

create table public.bank_accounts (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default (auth.jwt() ->> 'sub') references public.profiles (user_id) on delete cascade,
  connection_id uuid not null references public.connections (id) on delete cascade,
  provider_account_id text not null,
  institution text not null default '',
  name text not null default '',
  mask text not null default '',
  type text not null check (type in ('checking', 'savings', 'credit_card', 'investment', 'loan')),
  tier text not null check (tier in ('operating', 'reserve', 'long_term', 'excluded')),
  purpose text check (purpose in ('emergency', 'goals')),
  payment_due_day smallint check (payment_due_day between 1 and 31),
  pays_in_full boolean not null default true,
  balance_cents bigint not null,
  available_cents bigint,
  balance_as_of timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (connection_id, provider_account_id)
);
create index bank_accounts_user on public.bank_accounts (user_id);

create table public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  user_id text not null default (auth.jwt() ->> 'sub') references public.profiles (user_id) on delete cascade,
  account_id uuid not null references public.bank_accounts (id) on delete cascade,
  provider_txn_id text not null,
  posted_date date not null,
  amount_cents bigint not null,
  merchant text not null default '',
  category text not null default '',
  is_internal_transfer boolean not null default false,
  created_at timestamptz not null default now(),
  unique (account_id, provider_txn_id)
);
create index bank_transactions_user_date on public.bank_transactions (user_id, posted_date desc);

create trigger connections_touch before update on public.connections
  for each row execute function public.touch_updated_at();
create trigger bank_accounts_touch before update on public.bank_accounts
  for each row execute function public.touch_updated_at();

-- Row-level security on every table.
alter table public.connections enable row level security;
alter table public.connection_secrets enable row level security; -- no policies: server only
alter table public.bank_accounts enable row level security;
alter table public.bank_transactions enable row level security;

create policy "Own connections: read" on public.connections for select to authenticated
  using ((select auth.jwt() ->> 'sub') = user_id);

create policy "Own bank accounts: read" on public.bank_accounts for select to authenticated
  using ((select auth.jwt() ->> 'sub') = user_id);
create policy "Own bank accounts: change settings" on public.bank_accounts for update to authenticated
  using ((select auth.jwt() ->> 'sub') = user_id)
  with check ((select auth.jwt() ->> 'sub') = user_id);

create policy "Own bank transactions: read" on public.bank_transactions for select to authenticated
  using ((select auth.jwt() ->> 'sub') = user_id);

-- Grants. Signed-in users read their rows and may change only an account's settings
-- (column-level grant); creating, syncing and deleting go through the server.
-- Signed-out visitors (anon) get nothing.
revoke all on table public.connections, public.connection_secrets, public.bank_accounts, public.bank_transactions from anon, authenticated;
grant select on table public.connections to authenticated;
grant select on table public.bank_accounts to authenticated;
grant update (name, tier, purpose, payment_due_day, pays_in_full) on table public.bank_accounts to authenticated;
grant select on table public.bank_transactions to authenticated;

grant select, insert, update, delete on table public.connections, public.connection_secrets, public.bank_accounts, public.bank_transactions to service_role;
