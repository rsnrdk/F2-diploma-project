#!/bin/sh
# ЛИШЕ для розробки й тестів: Vault, який сам себе ініціалізує й розпечатує.
#
# Не dev-режим, бо там усе в пам'яті: після перезапуску в базі лишалися б сертифікати ключів,
# яких у Vault уже немає. Ключ розпечатування лежить поруч із даними, тому на стенді так
# робити не можна: том став би рівноцінним самим ключам (10 §4)
set -eu
: "${VAULT_TOKEN:?VAULT_TOKEN is not set}"
admin_token=$VAULT_TOKEN
init_file=/vault/file/local-init.txt

vault server -config="$(dirname "$0")/vault.hcl" &
server=$!
# docker stop надсилає TERM і скрипту, і Vault. Чекаємо, поки Vault закриє сховище
trap 'wait "$server"' TERM INT

# 0 – працює, 2 – запечатаний, 1 – ще не відповідає
sealed_status() {
  vault status >/dev/null 2>&1 && echo 0 || echo $?
}
while [ "$(sealed_status)" = 1 ]; do
  kill -0 "$server" 2>/dev/null || exit 1
  sleep 0.1
done

if [ ! -f "$init_file" ]; then
  umask 077
  # Через тимчасовий файл: невдалий init не лишить порожнього
  vault operator init -key-shares=1 -key-threshold=1 >"$init_file.tmp"
  mv "$init_file.tmp" "$init_file"
fi
init_value() {
  sed -n "s/^$1: //p" "$init_file"
}

vault operator unseal "$(init_value 'Unseal Key 1')" >/dev/null

# Токен адміністратора – той, що в .env, а не випадковий із першого запуску
VAULT_TOKEN=$(init_value 'Initial Root Token')
until vault token lookup >/dev/null 2>&1; do
  sleep 0.1
done
VAULT_TOKEN=$admin_token vault token lookup >/dev/null 2>&1 ||
  vault token create -id="$admin_token" -policy=root -orphan >/dev/null

echo 'Local Vault is ready'
wait "$server"
