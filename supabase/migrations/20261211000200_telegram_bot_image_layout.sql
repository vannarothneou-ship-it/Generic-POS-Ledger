alter table public.telegram_bot_config
  add column if not exists image_layout text not null default '4up';

update public.telegram_bot_config
set image_layout = '4up'
where id = 'default';
