# PFaaS

**PFaaS** (Provably Fair as a Service) – сервіс, який генерує випадкові результати так, що кожен може
перевірити: результат визначено чесно і не підмінено після операції. Платформа отримує результат
через API разом із доказом (commit-reveal, HMAC-SHA256, підпис Ed25519), а перевірити його можна
незалежно, не довіряючи ні платформі, ні самому PFaaS.

**Draws** – застосунок-приклад інтегратора: онлайн-розіграші, які користуються ядром
через той самий публічний API, що й будь-яка інша платформа.

## Структура репозиторію

```text
.github/workflows/   CI (GitHub Actions)
docs/                тексти кваліфікаційної роботи
src/                 Nx-монорепозиторій – увесь код
├── apps/            застосунки (NestJS)
├── libs/            бібліотеки, які імпортують застосунки
├── tools/           утиліти командного рядка
└── infra/           docker compose, nginx, ініціалізація PostgreSQL і Vault
```

### Застосунки

| Застосунок           | Порт | Призначення                                              |
| -------------------- | ---- | -------------------------------------------------------- |
| `core-api`           | 3000 | Ядро: seed-пари, операції, reveal, перевірка результатів |
| `onboarding-service` | 3001 | Платформи, API-ключі, сертифікація ключів підпису        |
| `draws-api`          | 3100 | Розіграші (застосунок-інтегратор)                        |
| `draws-worker`       | 3101 | Фонове виконання розіграшів із черги                     |

### Бібліотеки

| Бібліотека       | Призначення                                                                  |
| ---------------- | ---------------------------------------------------------------------------- |
| `crypto-core`    | Чистий TypeScript (Node і браузер): канонічний JSON, SHA-256, HMAC, адаптери |
| `core-contracts` | DTO і коди помилок API ядра                                                  |
| `core-db`        | База `core`: сутності TypeORM і міграції                                     |
| `key-store`      | Порти сховища ключів: підпис, шифрування seed, створення ключів              |
| `sdk`            | TypeScript-клієнт API PFaaS                                                  |
| `draws-domain`   | Логіка розіграшів: учасники, дерево Меркла, drand                            |
| `test-vectors`   | Еталонні вектори з документації                                              |
| `logging`        | Налаштування pino: JSON-логи, приховування секретів, `X-Request-Id`          |
| `metrics`        | Метрики Prometheus на окремому порту: запити, пул бази, стан процесу         |

## Що потрібно

- Node.js 24 (та сама версія, що в CI) і npm
- Docker із Compose v2 або новішим (на Windows – Docker Desktop)
- Git

Шлях до репозиторію не повинен містити дужок `(` `)`: через них `nx serve` не запускається.

## Швидкий старт

Усі команди нижче виконуються з теки `src/`.

```sh
git clone https://github.com/rsnrdk/F2-diploma-project.git
cd F2-diploma-project/src
npm ci
```

Створіть файл із паролями для контейнерів і замініть у ньому значення `change-me-...`:

```sh
cp infra/compose/.env.example infra/compose/.env              # bash
Copy-Item infra/compose/.env.example infra/compose/.env       # PowerShell
```

Підніміть оточення і налаштуйте його (один раз):

```sh
npm run infra:up
npx nx run core-migrate:run     # таблиці бази core
npm run vault:init              # ключі, політики й аудит-лог Vault; надрукує PFAAS_ROOT_PUBLIC_KEY=...
npm run vault:credentials       # надрукує чотири рядки CORE_API_VAULT_... та ONBOARDING_VAULT_...
npm run admin:token             # надрукує ONBOARDING_ADMIN_TOKEN=...
```

Перенесіть усі шість рядків у `infra/compose/.env` замість порожніх і запустіть застосунок:

```sh
npx nx serve core-api
```

Перевірка (у PowerShell – `curl.exe`, а не `curl`):

```sh
curl -i http://localhost:3000/health/live            # напряму
curl -i http://localhost:8080/core/health/ready      # через nginx
```

Очікувана відповідь: `200 OK` і `{"status":"ok",...}`.

## Локальне оточення

`npm run infra:up` піднімає контейнери й чекає, поки всі стануть healthy. Порти відкриті лише
на `127.0.0.1`.

| Сервіс        | Адреса           | Призначення                                                           |
| ------------- | ---------------- | --------------------------------------------------------------------- |
| `postgres`    | `127.0.0.1:5433` | PostgreSQL 18: бази `core` і `draws` з окремими користувачами         |
| `redis-core`  | `127.0.0.1:6379` | Rate limiting ядра, без збереження на диск                            |
| `redis-draws` | `127.0.0.1:6380` | Черга задач розіграшів: AOF, `noeviction`                             |
| `vault`       | `127.0.0.1:8200` | HashiCorp Vault: ключі підпису й шифрування seed                      |
| `nginx`       | `127.0.0.1:8080` | Gateway: `/core/` → `core-api` (3000), `/draws/` → `draws-api` (3100) |

PostgreSQL слухає порт 5433, а не 5432, щоб не конфліктувати з локально встановленим PostgreSQL.

| Команда               | Що робить                               |
| --------------------- | --------------------------------------- |
| `npm run infra:up`    | Підняти оточення                        |
| `npm run infra:down`  | Зупинити (дані зберігаються)            |
| `npm run infra:reset` | Зупинити й **видалити всі дані** (томи) |
| `npm run infra:ps`    | Стан контейнерів                        |
| `npm run infra:logs`  | Логи контейнерів                        |

### База `core`

Таблиці створюють міграції з `libs/core-db`. Застосувати нові (повторний запуск безпечний):

```sh
npx nx run core-migrate:run
```

Ролі створює `infra/postgres/init/01-databases.sh` – лише під час першого старту з порожнім томом:

| Роль         | Хто користується     | Права                                                                       |
| ------------ | -------------------- | --------------------------------------------------------------------------- |
| `core_owner` | лише міграції        | власник таблиць                                                             |
| `core_api`   | `core-api`           | читати все, додавати конфігурації моделей, змінювати політику в межах стелі |
| `onboarding` | `onboarding-service` | платформи й ключі: створювати, відкликати, змінювати стелі й ліміти         |

### Vault

| Команда                     | Що робить                                                                                           |
| --------------------------- | --------------------------------------------------------------------------------------------------- |
| `npm run vault:init`        | Аудит-лог, ключі, політики й ролі сервісів. Повторний запуск безпечний, ключі лишаються ті самі     |
| `npm run vault:credentials` | Видає `role_id` і новий `secret_id` для `core-api` та `onboarding-service`. Попередні далі працюють |

Обидві потрібні після першого запуску і після `npm run infra:reset`, а `vault:init` – ще й
після зміни політик у `infra/vault/policies`.

Локальний Vault зберігає дані в томі й розпечатує себе сам (`infra/vault/local`). Ключ
розпечатування при цьому лежить поруч із даними, тому **такий запуск – лише для розробки**.

### Root-ключ

Публічний root-ключ PFaaS – якір довіри: ним верифікатор перевіряє сертифікати ключів платформ, а
отже й усі результати. Його **не завантажують з API**: зламаний сервер віддав би свій. Він вшитий у
верифікатори й опублікований тут, щоб вшите значення можна було звірити.

| Оточення   | `PFAAS_ROOT_PUBLIC_KEY`                             |
| ---------- | --------------------------------------------------- |
| Демо-стенд | з'явиться разом зі стендом                          |
| Локальне   | свій у кожного: останній рядок `npm run vault:init` |

Як вшити його у верифікатор – [`libs/crypto-core`](src/libs/crypto-core/README.md).

### Платформи й ключі

Платформами керує `onboarding-service`. Він слухає лише `127.0.0.1:3001`, nginx його не проксує, а
кожен запит вимагає `Authorization: Bearer <ONBOARDING_ADMIN_TOKEN>`.

Найзручніше – командами `pt-admin`. Сервіс має бути запущений (`npx nx serve onboarding-service`), а
програму треба один раз зібрати, і ще раз після зміни її коду:

```sh
npx nx build pt-admin
node dist/tools/pt-admin/main.js onboard platform_demo --name "Демо"
```

`onboard` створює платформу, її ключ підпису й API-ключ, який показує лише раз. Повторний запуск
безпечний: зроблене він пропускає.

| Команда                                         | Що робить                                                     |
| ----------------------------------------------- | ------------------------------------------------------------- |
| `platforms list`                                | Усі платформи, їхня політика й межі                           |
| `platforms limits platform_demo --max-rolls 50` | Змінити межі (ще `--max-age`, `--rps`), решта лишається       |
| `signing-keys list platform_demo`               | Ключі підпису і скільки днів їм лишилося                      |
| `signing-keys certify platform_demo 2`          | Ротація: видати ключ наступної версії                         |
| `signing-keys revoke platform_demo 1`           | Відкликати ключ. Без `--yes` лише покаже наслідки             |
| `api-keys issue platform_demo --label "main"`   | Видати ще один API-ключ. `api-keys list`, `revoke` – так само |
| `--help`                                        | Усі команди                                                   |

- `--json` у будь-якій команді дає повну відповідь для скриптів. Код виходу: `0` – зроблено, `1` –
  сервіс відмовив, `2` – команду набрано неправильно або не підтверджено.
- Не запускайте через `npx nx run`: Nx зберігає надруковане на диску, а тут друкується API-ключ.
- Токен береться з `ONBOARDING_ADMIN_TOKEN` (локально – з `infra/compose/.env`), інша адреса сервісу –
  з `ONBOARDING_URL`.

Самі маршрути, якими користується `pt-admin`:

| Маршрут                                             | Що робить                                                            |
| --------------------------------------------------- | -------------------------------------------------------------------- |
| `POST /platforms`                                   | Створити платформу: `{ "platformId": "platform_demo", "name": "…" }` |
| `GET /platforms`                                    | Список платформ                                                      |
| `PUT /platforms/{platformId}/limits`                | Стелі політики й ліміт запитів                                       |
| `PUT /platforms/{platformId}/signing-keys/{версія}` | Ключ підпису з сертифікатом: `1` – перший, наступна – ротація        |
| `GET /platforms/{platformId}/signing-keys`          | Усі сертифікати платформи                                            |
| `POST …/signing-keys/{версія}/revoke`               | Відкликати ключ: підписи після цієї миті недійсні                    |
| `POST /platforms/{platformId}/api-keys`             | Видати API-ключ: `{ "label": "…" }`. Показується лише раз            |
| `GET /platforms/{platformId}/api-keys`              | Список API-ключів, без самих ключів                                  |
| `POST …/api-keys/{apiKeyId}/revoke`                 | Відкликати API-ключ                                                  |

- **Планова ротація:** `PUT` наступної версії до закінчення `validUntil`. Старий ключ не відкликають.
- **Ключ скомпрометовано:** `PUT` наступної версії і одразу `revoke` старої. Якщо Vault недоступний,
  відкликати можна й без нього, але до появи нового ключа платформа не працюватиме.
- **Стелі й ліміт запитів** передаються всі три разом:
  `{ "maxRollsLimit": 200000, "maxAgeSecondsLimit": 604800, "requestsPerSecond": 100 }`. Найбільше
  можливе – 1 000 000 операцій, 30 днів і 10 000 запитів/с. Якщо чинна політика платформи вища за нову
  стелю, вона опускається разом із нею.

## Застосунки

```sh
npx nx serve core-api           # так само onboarding-service, draws-api, draws-worker
```

Кожен застосунок має два health-check ендпоінти:

- `GET /health/live` – процес живий;
- `GET /health/ready` – готовий приймати запити. `core-api` і `onboarding-service` перевіряють
  тут PostgreSQL і Vault. Без Vault `core-api` відповідає `200` зі статусом `degraded`, бо
  перевірка результатів працює і так, а `onboarding-service` – `503`.

Цим двом потрібні база й Vault, налаштовані за «Швидким стартом».

Усі маршрути `core-api`, крім позначених `@Public()`, вимагають API-ключ платформи:
`Authorization: Bearer pfaas_...`.

| Маршрут `core-api`   | Що робить                                                                                                           |
| -------------------- | ------------------------------------------------------------------------------------------------------------------- |
| `GET /policy`        | Політика платформи: скільки операцій і секунд діє одна seed-пара, а також стелі й ліміт запитів                     |
| `PUT /policy`        | Змінити її для нових пар: `{ "maxRolls": 500, "maxAgeSeconds": 7200 }`. Вище за стелю – `400 POLICY_LIMIT_EXCEEDED` |
| `POST /prize-tables` | Зареєструвати конфігурацію моделі (таблицю призів тощо) або її нову версію                                          |

Публічний реєстр – без API-ключа, з лімітом за IP:

| Маршрут `core-api`                                        | Що робить                                          |
| --------------------------------------------------------- | -------------------------------------------------- |
| `GET /platforms/{platformId}/prize-tables/{prizeTableId}` | Конфігурація: правила моделі, хеш, підпис, час дії |
| `GET /keys/{keyId}`                                       | Сертифікат ключа, яким її підписано                |

Маршрути `onboarding-service` – у розділі «Платформи й ключі».

Забагато запитів – `429 RATE_LIMITED` із заголовком `Retry-After`. Ліміт платформи (за замовчуванням
100 запитів/с) лежить у базі й змінюється через `PUT /platforms/{platformId}/limits` без перезапуску.
Лічильники – у `redis-core`; якщо він недоступний, `core-api` працює далі й рахує в пам'яті.

### Конфігурації моделей

Моделі: `weighted_table`, `threshold`, `binary`, `sector`, `shuffle`. Найкоротший приклад – `binary`:

```json
{
  "gameId": "coin",
  "gameType": "binary",
  "adapterVersion": 1,
  "multiplier": 19800
}
```

- Перша версія (`coin_v1`) діє одразу. Щоб змінити правила, надішліть новий зміст: `coin_v2` увімкнеться
  через 5 хвилин або в указаний `activeFrom` (`"2027-01-15T00:00:00.000Z"`), не раніший за ці 5 хвилин.
- Зареєстровану версію не можна ні змінити, ні видалити. Помилку в запланованій версії виправляє
  наступна з тим самим або ранішим `activeFrom`: діє завжди найновіша з тих, чий час настав.
- Той самий зміст удруге нової версії не створює: повертається наявна.
- `probability` і `expectedReturn` рахує PFaaS. Невідоме поле – `400 INVALID_CONFIG`.

### Конфігурація

| Файл                     | Хто читає                                                                        | У git                       |
| ------------------------ | -------------------------------------------------------------------------------- | --------------------------- |
| `infra/compose/.env`     | docker compose, `core-migrate`, `nx serve` для `core-api` і `onboarding-service` | ні, шаблон – `.env.example` |
| `src/.env` (за бажанням) | Nx підвантажує його для своїх задач (serve, test…)                               | ні                          |

Змінні для застосунків (у `src/.env` або в оточенні):

| Змінна                                         | За замовчуванням                | Опис                                                                  |
| ---------------------------------------------- | ------------------------------- | --------------------------------------------------------------------- |
| `CORE_API_PORT`                                | `3000`                          | Порт `core-api`                                                       |
| `ONBOARDING_SERVICE_PORT`                      | `3001`                          | Порт `onboarding-service`                                             |
| `ONBOARDING_SERVICE_HOST`                      | `127.0.0.1`                     | Адреса, яку він слухає. `0.0.0.0` – лише в закритій мережі            |
| `CORE_API_METRICS_PORT`                        | `4000`                          | Порт метрик `core-api`                                                |
| `ONBOARDING_SERVICE_METRICS_PORT`              | `4001`                          | Порт метрик `onboarding-service`                                      |
| `METRICS_HOST`                                 | `127.0.0.1`                     | Адреса, яку слухають порти метрик. `0.0.0.0` – лише в закритій мережі |
| `DRAWS_API_PORT`                               | `3100`                          | Порт `draws-api`                                                      |
| `DRAWS_WORKER_PORT`                            | `3101`                          | Порт `draws-worker`                                                   |
| `CORE_DB_HOST`, `CORE_DB_PORT`, `CORE_DB_NAME` | `127.0.0.1`, `5433`, `core`     | База ядра. Паролі ролей – в `infra/compose/.env`                      |
| `VAULT_ADDR`, `VAULT_TIMEOUT_MS`               | `http://127.0.0.1:8200`, `2000` | Vault. Облікові дані сервісів – в `infra/compose/.env`                |
| `CORE_REDIS_HOST`, `CORE_REDIS_PORT`           | `127.0.0.1`, `6379`             | `redis-core`: лічильники запитів                                      |
| `RATE_LIMIT_PUBLIC_PER_MINUTE`                 | `60`                            | Запитів за хвилину на IP, публічні маршрути                           |
| `RATE_LIMIT_BAD_KEY_PER_MINUTE`                | `20`                            | Запитів за хвилину на IP з неправильним API-ключем                    |
| `TRUSTED_PROXIES`                              | `loopback`                      | Адреси проксі, яким `core-api` вірить у `X-Forwarded-For`             |
| `LOG_LEVEL`                                    | `info`                          | `trace`, `debug`, `info`, `warn`, `error`, `fatal` або `silent`       |

### Логи

Застосунки пишуть логи в stdout у форматі JSON, по одному рядку на подію. Кожен запит отримує
ідентифікатор: його видно в логах і в заголовку відповіді `X-Request-Id`. Заголовки й тіла
запитів у логи не потрапляють, поля із секретами (`serverSeed`, токени Vault, API-ключі)
замінюються на `[Redacted]`.

Для зручного читання під час розробки:

```sh
npx nx serve core-api | npx pino-pretty
```

### Метрики

`core-api` і `onboarding-service` віддають метрики Prometheus на окремих портах, які nginx не проксує:

```sh
curl http://127.0.0.1:4000/metrics      # core-api
curl http://127.0.0.1:4001/metrics      # onboarding-service
```

| Метрика                                                          | Що показує                                                              |
| ---------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `http_request_duration_seconds{method,route,status}`             | Тривалість і кількість запитів. `499` – клієнт не дочекався відповіді   |
| `vault_request_duration_seconds{operation,status}`               | Те саме для викликів Vault. Немає відповіді – у `status` причина        |
| `db_pool_used_connections`, `db_pool_max_connections`            | Скільки з'єднань із базою зайнято і скільки їх може бути                |
| `db_pool_waiting_requests`                                       | Скільки запитів чекає на вільне з'єднання                               |
| `signing_certificate_valid_until_timestamp_seconds{platform_id}` | До якого часу платформа може підписувати. `0` – усі її ключі відкликано |
| `process_…`, `nodejs_…`                                          | Процесор, пам'ять, затримка event loop                                  |

Приклади запитів до Prometheus:

```promql
# скільки днів лишилося найновішому сертифікату; тривога – менше 30
(signing_certificate_valid_until_timestamp_seconds - time()) / 86400

# p95 за маршрутами
histogram_quantile(0.95, sum by (le, route) (rate(http_request_duration_seconds_bucket[5m])))

# частка відповідей 5xx
sum(rate(http_request_duration_seconds_count{status=~"5.."}[5m])) / sum(rate(http_request_duration_seconds_count[5m]))
```

## Тести й перевірки

```sh
npx nx run-many -t lint typecheck test build    # усе, що перевіряє CI
npx nx format:check --all                       # форматування (Prettier)
npx nx format:write                             # виправити форматування
npx nx test logging                             # тести одного проєкту
npx nx run-many -t test-integration             # тести зі справжніми PostgreSQL, Redis і Vault (потрібен Docker)
npx nx affected -t lint test build              # лише те, що змінилось відносно main
npx nx graph                                    # граф залежностей між проєктами
```

Межі між модулями перевіряє ESLint: ядро й розіграші не імпортують код одне одного, а бібліотеки
для Node і браузера (`crypto-core`, `sdk` тощо) не можуть залежати від Node-специфічного коду.

## CI

На кожен pull request і push у `main` GitHub Actions запускає чотири job-и:

- **Secrets scan (gitleaks)** – пошук паролів, токенів і ключів в усій історії git, винятки –
  у `.gitleaks.toml`;
- **Format, lint, typecheck, test, build** – ті самі перевірки, що й локально;
- **Integration tests (PostgreSQL)** – тести зі справжніми PostgreSQL, Redis і Vault у тимчасових
  контейнерах;
- **crypto-core in browsers** – тести `crypto-core` у Chromium, Firefox і WebKit.
