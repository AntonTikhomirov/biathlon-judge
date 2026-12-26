#!/usr/bin/env bash
# Лёгкое обращение к базе: время сервера и чтение таблицы events.
# Адрес и публичный ключ берутся оттуда же, откуда их берёт сборка приложения.
set -euo pipefail
cd "$(dirname "$0")/.."
env_file=${ENV_FILE:-.env.production}
url=$(sed -n 's/^VITE_SUPABASE_URL=//p' "$env_file")
key=$(sed -n 's/^VITE_SUPABASE_KEY=//p' "$env_file")
tries=${PING_TRIES:-4}
pause=${PING_PAUSE:-20}

# get <путь> <регулярка верного ответа>
get() {
  local i out code body
  for ((i = 1; i <= tries; i++)); do
    out=$(curl -sS --max-time 20 -w $'\n%{http_code}' -H "apikey: $key" -H 'x-race-id: LINK-TEST' "$url/rest/v1/$1") || out=$'\n000'
    code=${out##*$'\n'}
    body=${out%$'\n'*}
    if [[ $code == 200 && $body =~ $2 ]]; then echo "OK $1"; return 0; fi
    echo "Попытка $i: $1, HTTP $code"
    if [[ $code == 540 ]]; then break; fi
    if ((i < tries)); then sleep "$pause"; fi
  done
  if [[ $code == 540 ]]; then
    echo "::error::База на паузе. Откройте панель Supabase и нажмите Resume project."
  else
    echo "::error::База не отвечает как надо (HTTP $code). Проверьте проект в панели Supabase."
  fi
  return 1
}

get 'rpc/server_time' '^[0-9]+$'
get 'events?select=seq&limit=1' '^\['
