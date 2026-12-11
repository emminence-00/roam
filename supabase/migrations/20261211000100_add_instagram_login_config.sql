alter table publishing_apps
  add column if not exists login_config_id text;
