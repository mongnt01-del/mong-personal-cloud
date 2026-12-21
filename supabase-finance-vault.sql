create table if not exists public.finance_vaults (
  user_id uuid not null references auth.users(id) on delete cascade,
  module text not null check (module in ('finance-core', 'payslip')),
  ciphertext text not null,
  iv text not null,
  kdf_salt text not null default '',
  kdf_verifier text not null default '',
  updated_at timestamptz not null default now(),
  primary key (user_id, module)
);

alter table public.finance_vaults
  add column if not exists kdf_salt text not null default '',
  add column if not exists kdf_verifier text not null default '';

alter table public.finance_vaults enable row level security;

drop policy if exists "Users read own finance vault" on public.finance_vaults;
create policy "Users read own finance vault"
on public.finance_vaults for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists "Users insert own finance vault" on public.finance_vaults;
create policy "Users insert own finance vault"
on public.finance_vaults for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Users update own finance vault" on public.finance_vaults;
create policy "Users update own finance vault"
on public.finance_vaults for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users delete own finance vault" on public.finance_vaults;
create policy "Users delete own finance vault"
on public.finance_vaults for delete
to authenticated
using (auth.uid() = user_id);

create table if not exists public.album_covers (
  user_id uuid not null references auth.users(id) on delete cascade,
  album_key text not null,
  file_key text not null,
  updated_at timestamptz not null default now(),
  primary key (user_id, album_key)
);

alter table public.album_covers enable row level security;

drop policy if exists "Users read own album covers" on public.album_covers;
create policy "Users read own album covers"
on public.album_covers for select
to authenticated
using (auth.uid() = user_id);

drop policy if exists "Users insert own album covers" on public.album_covers;
create policy "Users insert own album covers"
on public.album_covers for insert
to authenticated
with check (auth.uid() = user_id);

drop policy if exists "Users update own album covers" on public.album_covers;
create policy "Users update own album covers"
on public.album_covers for update
to authenticated
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

drop policy if exists "Users delete own album covers" on public.album_covers;
create policy "Users delete own album covers"
on public.album_covers for delete
to authenticated
using (auth.uid() = user_id);
