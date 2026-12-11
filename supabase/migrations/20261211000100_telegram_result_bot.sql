-- Telegram Channel Auto-Post Bot Configuration & Deduplication Log (@vnresult168)

create table if not exists public.telegram_bot_config (
  id text primary key default 'default',
  channel_id text not null default '@vnresult168',
  enabled boolean not null default true,
  vn_caption_template text not null default E'🔴 លទ្ធផលឆ្នោត {market} · {time}\n📅 ថ្ងៃទី {date}\n🏆 A: {A} | B: {B} | C: {C} | D: {D}\n👉 តាមដានលទ្ធផលរហ័ស៖ https://t.me/vnresult168',
  kh_caption_template text not null default E'🔵 លទ្ធផលឆ្នោតខ្មែរថ្មី · {time}\n📅 ថ្ងៃទី {date}\n🏆 A: {A} | B: {B} | C: {C} | D: {D}\n👉 តាមដានលទ្ធផលរហ័ស៖ https://t.me/vnresult168',
  updated_at timestamptz not null default now()
);

insert into public.telegram_bot_config (id, channel_id, enabled)
values ('default', '@vnresult168', true)
on conflict (id) do nothing;

create table if not exists public.telegram_posted_draws (
  id uuid primary key default gen_random_uuid(),
  draw_date text not null,
  session_id text not null,
  channel_id text not null default '@vnresult168',
  telegram_message_id text,
  caption_used text,
  posted_at timestamptz not null default now(),
  constraint telegram_posted_draws_unique unique (draw_date, session_id, channel_id)
);

create index if not exists idx_telegram_posted_draws_date
  on public.telegram_posted_draws (draw_date desc, posted_at desc);

alter table public.telegram_bot_config enable row level security;
alter table public.telegram_posted_draws enable row level security;

drop policy if exists "authenticated_read_telegram_bot_config" on public.telegram_bot_config;
create policy "authenticated_read_telegram_bot_config"
  on public.telegram_bot_config for select
  to authenticated
  using (true);

drop policy if exists "authenticated_write_telegram_bot_config" on public.telegram_bot_config;
create policy "authenticated_write_telegram_bot_config"
  on public.telegram_bot_config for all
  to authenticated
  using (true)
  with check (true);

drop policy if exists "authenticated_read_telegram_posted_draws" on public.telegram_posted_draws;
create policy "authenticated_read_telegram_posted_draws"
  on public.telegram_posted_draws for select
  to authenticated
  using (true);

drop policy if exists "authenticated_write_telegram_posted_draws" on public.telegram_posted_draws;
create policy "authenticated_write_telegram_posted_draws"
  on public.telegram_posted_draws for all
  to authenticated
  using (true)
  with check (true);
