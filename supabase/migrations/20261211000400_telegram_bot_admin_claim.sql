-- Forward-only migration: add admin_user_ids array to telegram_bot_config
-- Supports one-time first-run admin claim when TELEGRAM_ADMIN_USER_IDS env var is not yet set.
-- Server env TELEGRAM_ADMIN_USER_IDS always takes precedence when configured.

alter table public.telegram_bot_config
  add column if not exists admin_user_ids text[] not null default '{}';
