#!/usr/bin/env bash
# Виконується ОДИН раз: при першому старті контейнера з порожнім томом.
# Створює окремі ролі й бази для ядра і для Draws.
# Draws не може під'єднатися до бази ядра (роадмап §5.4) - це гарантує сама БД.

# Зупинитися, якщо пароль не задано (інакше роль отримала б порожній пароль)
: "${CORE_DB_PASSWORD:?CORE_DB_PASSWORD is not set}"
: "${DRAWS_DB_PASSWORD:?DRAWS_DB_PASSWORD is not set}"

# Паролі передаються як змінні psql (:'name') - psql сам їх екранує
psql -v ON_ERROR_STOP=1 \
  --username "$POSTGRES_USER" \
  --dbname postgres \
  --set core_password="$CORE_DB_PASSWORD" \
  --set draws_password="$DRAWS_DB_PASSWORD" <<'EOSQL'
CREATE ROLE core_app LOGIN PASSWORD :'core_password';
CREATE ROLE draws_app LOGIN PASSWORD :'draws_password';

CREATE DATABASE core OWNER core_app;
CREATE DATABASE draws OWNER draws_app;

-- За замовчуванням під'єднатися до бази може будь-яка роль (PUBLIC).
-- Забираємо це право: до core - лише core_app, до draws - лише draws_app.
REVOKE CONNECT, TEMPORARY ON DATABASE core FROM PUBLIC;
REVOKE CONNECT, TEMPORARY ON DATABASE draws FROM PUBLIC;
EOSQL
