#!/bin/sh
# Налаштовує Vault для PFaaS: аудит-лог, ключі, політики, AppRole (10 §5, §8).
#   npm run vault:init
#
# Потрібні VAULT_ADDR і токен адміністратора у VAULT_TOKEN. Vault має бути розпечатаний.
# Повторний запуск безпечний: ключі лишаються ті самі, а політики й ролі повертаються до
# стану з цього репозиторію. Секретів не друкує, їх видає issue-credentials.sh.
# Останній рядок – публічний root-ключ, якір довіри верифікаторів (07 §2)
set -eu
cd "$(dirname "$0")"

fail() {
  echo "init.sh: $1" >&2
  exit 1
}

create_key() {
  name=$1 type=$2
  # Якщо ключ уже є, Vault його не змінює
  vault write "transit/keys/$name" type="$type" >/dev/null

  # Не виправляємо, а зупиняємось: ключ, який можна було вивантажити, міг уже витекти (10 §3)
  for expected in type="$type" exportable=false allow_plaintext_backup=false deletion_allowed=false; do
    actual=$(vault read -field="${expected%%=*}" "transit/keys/$name")
    [ "$actual" = "${expected#*=}" ] ||
      fail "key $name must have $expected, but it is $actual"
  done
  echo "Key $name: ok"
}

# Аудит-лог – перший: у ньому має бути й створення ключів
vault audit list 2>/dev/null | grep -q '^file/' ||
  vault audit enable file file_path=/vault/logs/audit.log

vault secrets list | grep -q '^transit/' || vault secrets enable transit
create_key seed_encryption_key aes256-gcm96
create_key root_signing_key ed25519

vault auth list | grep -q '^approle/' || vault auth enable approle
# Інакше після 5 хибних secret_id Vault блокує роль навіть для правильного, і сервіс може
# зупинити кожен, хто знає role_id. Підібрати secret_id нереально: це випадковий UUID
vault auth tune -user-lockout-disable=true approle/

for service in core-api onboarding-service; do
  vault policy write "$service" "policies/$service.hcl"
  vault write "auth/approle/role/$service" \
    token_policies="$service" token_ttl=1h token_max_ttl=4h
done

# Перша версія ключа: саме нею підписує VaultKeyStore, навіть якщо хтось виконає rotate
root_public_key=$(vault read -format=json transit/keys/root_signing_key |
  sed -n 's/^ *"public_key": "\(.*\)".*/\1/p' | head -n 1 | base64 -d | xxd -p -c 32)
[ ${#root_public_key} = 64 ] || fail 'cannot read the public root key'

echo 'Vault is configured'
echo "PFAAS_ROOT_PUBLIC_KEY=$root_public_key"
