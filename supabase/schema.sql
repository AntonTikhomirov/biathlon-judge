-- Схема для Supabase (SQL Editor → вставить → Run). Бесплатного тарифа хватает.
-- Модель: неизменяемый журнал событий. Ни UPDATE, ни DELETE клиентам не разрешены.

create table if not exists races (
  id text primary key,                 -- код гонки, 6 символов
  data jsonb not null,                 -- настройки и стартовый протокол
  updated_at bigint not null
);

create table if not exists events (
  seq bigserial unique,                -- порядок поступления на сервер (для догрузки)
  id uuid primary key,                 -- создаётся на телефоне: повторная отправка безопасна
  race_id text not null,
  device_id text not null,
  judge text,
  role text not null,
  type text not null,
  bib int,
  payload jsonb not null,
  captured_at bigint not null,         -- часы устройства, мс
  clock_offset int not null default 0, -- поправка к серверу, мс
  supersedes uuid,                     -- какое событие исправляет/отменяет
  received_at timestamptz not null default now()
);
create index if not exists events_race_seq on events (race_id, seq);

-- Серверное время для синхронизации часов судейских телефонов
create or replace function server_time() returns bigint
language sql stable as $$ select (extract(epoch from clock_timestamp()) * 1000)::bigint $$;

-- Доступ: код гонки — ключ. Клиент шлёт его заголовком x-race-id, и anon видит/пишет
-- только строки этой гонки. Перечислить чужие гонки или прочитать их без кода нельзя.
-- Применять ПОСЛЕ выкладки приложения, которое шлёт заголовок (иначе старые клиенты получат пустоту).
create or replace function req_race() returns text
language sql stable as $$ select nullif(current_setting('request.headers', true)::json ->> 'x-race-id', '') $$;

alter table races enable row level security;
alter table events enable row level security;
drop policy if exists races_read on races;
drop policy if exists races_write on races;
drop policy if exists races_update on races;
drop policy if exists events_read on events;
drop policy if exists events_insert on events;
create policy races_read on races for select to anon using (id = req_race());
create policy races_write on races for insert to anon with check (id = req_race());
create policy races_update on races for update to anon using (id = req_race()) with check (id = req_race());
create policy events_read on events for select to anon using (race_id = req_race());
create policy events_insert on events for insert to anon with check (race_id = req_race());
revoke all on races, events from anon;
grant select, insert, update on races to anon;
grant select, insert on events to anon;
grant usage, select on sequence events_seq_seq to anon;
grant execute on function server_time() to anon;
grant execute on function req_race() to anon;
