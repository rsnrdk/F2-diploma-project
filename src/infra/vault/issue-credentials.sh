#!/bin/sh
# Видає сервісам role_id і НОВИЙ secret_id. Друкує рядки для .env.
#   npm run vault:credentials
#
# Раніше видані secret_id далі діють, тому замінити їх можна без зупинки сервісу
set -eu

[ $# -gt 0 ] || {
  echo 'Usage: issue-credentials.sh core-api|onboarding-service ...' >&2
  exit 1
}

for service in "$@"; do
  case $service in
    core-api) prefix=CORE_API ;;
    onboarding-service) prefix=ONBOARDING ;;
    *)
      echo "issue-credentials.sh: unknown service $service" >&2
      exit 1
      ;;
  esac

  role=auth/approle/role/$service
  role_id=$(vault read -field=role_id "$role/role-id")
  secret_id=$(vault write -force -field=secret_id "$role/secret-id")
  echo "${prefix}_VAULT_ROLE_ID=$role_id"
  echo "${prefix}_VAULT_SECRET_ID=$secret_id"
done
