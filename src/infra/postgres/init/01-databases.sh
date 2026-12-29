#!/usr/bin/env bash
# Виконується ОДИН раз: при першому старті контейнера з порожнім томом.
# Створює окремі ролі й бази для ядра і для Draws.
# Draws не може під'єднатися до бази ядра (роадмап §5.4) - це гарантує сама БД.
#
# Ролі бази core:
#   core_owner - власник таблиць, ним виконуються лише міграції;
#   core_api   - сервіс core-api;
#   onboarding - сервіс onboarding-service.
# Права двох останніх на таблиці видають міграції (libs/core-db): разом із таблицями.

# Зупинитися, якщо пароль не задано (інакше роль отримала б порожній пароль)
: "${CORE_OWNER_DB_PASSWORD:?CORE_OWNER_DB_PASSWORD is not set}"
: "${CORE_API_DB_PASSWORD:?CORE_API_DB_PASSWORD is not set}"
: "${ONBOARDING_DB_PASSWORD:?ONBOARDING_DB_PASSWORD is not set}"
: "${DRAWS_DB_PASSWORD:?DRAWS_DB_PASSWORD is not set}"

# Паролі передаються як змінні psql (:'name') - psql сам їх екранує
psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname postgres \
  --set core_owner_password="$CORE_OWNER_DB_PASSWORD" \
  --set core_api_password="$CORE_API_DB_PASSWORD" \
  --set onboarding_password="$ONBOARDING_DB_PASSWORD" \
  --set draws_password="$DRAWS_DB_PASSWORD" <<'EOSQL'
CREATE ROLE core_owner LOGIN PASSWORD :'core_owner_password';
CREATE ROLE core_api LOGIN PASSWORD :'core_api_password';
CREATE ROLE onboarding LOGIN PASSWORD :'onboarding_password';
CREATE ROLE draws_app LOGIN PASSWORD :'draws_password';

CREATE DATABASE core OWNER core_owner;
CREATE DATABASE draws OWNER draws_app;

-- За замовчуванням під'єднатися до бази може будь-яка роль (PUBLIC).
-- Забираємо це право: до core - лише ролі ядра, до draws - лише draws_app.
REVOKE CONNECT, TEMPORARY ON DATABASE core FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE draws FROM PUBLIC;
GRANT CONNECT ON DATABASE core TO core_api, onboarding;
EOSQL
