# РОЗДІЛ 2. ПРОЄКТУВАННЯ АРХІТЕКТУРИ СИСТЕМИ

Архітектуру змодельовано за методологією C4 Model (рівні Context, Container, Component) у форматі Diagrams-as-Code (Mermaid.js, flowchart з ELK-розкладкою та нотацією C4). Кожен елемент схем трасується до вимог специфікації [srs.md](srs.md); ключові технологічні рішення обґрунтовано в [adr/](adr/).

---

## 2.1 Контекстне та контейнерне моделювання системи (C4 Model)

<a id="diagram-level1"></a>
### 2.1.1 Рівень 1. System Context

```mermaid
---
title: ProvaTrace – System Context (C4 Level 1)
config:
  layout: elk
  elk:
    layeringStrategy: LONGEST_PATH_SOURCE
  flowchart:
    curve: linear
    wrappingWidth: 320
---
flowchart TB
    owner["<b>Власник системи-інтегратора</b><br/>[Person]<br/><br/>Керує API-ключами, конфігураціями<br/>моделей і політикою seed-пар"]
    verifier["<b>Перевіряючий</b><br/>[Person]<br/><br/>Учасник або аудитор; перевіряє<br/>результати без автентифікації"]
    admin["<b>Адміністратор ProvaTrace</b><br/>[Person]<br/><br/>Онбординг, сертифікація<br/>та відкликання ключів"]

    integrator["<b>Бекенд системи-інтегратора</b><br/>[Software System]<br/><br/>Ініціює generate / roll / reveal<br/>і показує результати учасникам"]
    cdn["<b>CDN (Cloudflare)</b><br/>[Software System]<br/><br/>Кешування публічного реєстру<br/>та статичних застосунків"]
    pt["<b>ProvaTrace</b><br/>[Software System]<br/><br/>Генерація випадкових результатів<br/>із криптографічним доказом<br/>і публічна верифікація"]
    idp["<b>Identity Provider</b><br/>[Software System]<br/><br/>OIDC-провайдер облікових<br/>записів власників"]

    integrator -- "generate / roll / reveal,<br/>реєстрація конфігурацій<br/><i>[REST / HTTPS, API key]</i>" --> pt
    owner -- "Вхід<br/><i>[OIDC Authorization Code + PKCE / HTTPS]</i>" --> idp
    owner -- "Керування ключами та моделями<br/><i>[REST / HTTPS, Bearer JWT]</i>" --> pt
    pt -- "Отримання JWKS<br/>для перевірки JWT<br/><i>[HTTPS]</i>" --> idp
    verifier -- "Сторінка верифікації,<br/>читання реєстру<br/><i>[HTTPS]</i>" --> cdn
    cdn -- "Запити при відсутності в кеші<br/><i>[REST / HTTPS]</i>" --> pt
    admin -- "Онбординг і сертифікація<br/><i>[HTTPS, mTLS]</i>" --> pt

    owner ~~~ integrator

    classDef person fill:#08427b,stroke:#052e56,color:#ffffff
    classDef system fill:#1168bd,stroke:#0b4884,color:#ffffff
    classDef external fill:#8a8a8a,stroke:#6b6b6b,color:#ffffff
    class owner,verifier,admin person
    class pt system
    class integrator,cdn,idp external
```

**Опис елементів**

| Елемент | Тип | Роль | Протокол взаємодії | Трасування |
|---|---|---|---|---|
| ProvaTrace | System | Формує результати операцій, підписує їх, веде публічний реєстр | – | [SRS 1.2](srs.md#12-межі-системи-scope) |
| Бекенд системи-інтегратора | System_Ext | Викликає життєвий цикл seed-пар і генерацію результатів | REST / HTTPS, API-ключ у заголовку | [SRS-FUN-08](srs.md#srs-fun-08), [SRS-FUN-11](srs.md#srs-fun-11), [SRS-FUN-23](srs.md#srs-fun-23) |
| Власник системи-інтегратора | Person | Працює в кабінеті | OIDC (Authorization Code + PKCE), Bearer JWT | [SRS-NFR-SEC-03](srs.md#srs-nfr-sec-03) |
| Перевіряючий | Person | Перевіряє операції без облікового запису | HTTPS через CDN | [SRS-FUN-19](srs.md#srs-fun-19), [SRS-FUN-22](srs.md#srs-fun-22) |
| Адміністратор ProvaTrace | Person | Онбординг і сертифікація ключів | HTTPS з mTLS у внутрішній мережі | [SRS-FUN-02](srs.md#srs-fun-02), [SRS-FUN-03](srs.md#srs-fun-03) |
| Identity Provider | System_Ext | Видає JWT власникам, публікує JWKS | OIDC / HTTPS | [SRS-NFR-SEC-03](srs.md#srs-nfr-sec-03) |
| CDN | System_Ext | Віддає кешовані незмінні дані реєстру | HTTPS | [SRS-NFR-PERF-02](srs.md#srs-nfr-perf-02) |

<a id="diagram-level2"></a>
### 2.1.2 Рівень 2. Container Diagram

```mermaid
---
title: ProvaTrace – Container Diagram (C4 Level 2)
config:
  layout: elk
  elk:
    layeringStrategy: LONGEST_PATH_SOURCE
  flowchart:
    curve: linear
    wrappingWidth: 320
---
flowchart TB
    owner["<b>Власник системи-інтегратора</b><br/>[Person]"]
    verifier["<b>Перевіряючий</b><br/>[Person]"]
    admin["<b>Адміністратор ProvaTrace</b><br/>[Person]"]
    integrator["<b>Бекенд системи-інтегратора</b><br/>[Software System]"]
    cdn["<b>CDN</b><br/>[Software System: Cloudflare]"]
    idp["<b>Identity Provider</b><br/>[Software System: OIDC]"]

    subgraph pt["ProvaTrace [Software System]"]
        verifierApp["<b>Verifier Web App</b><br/>[Container: TypeScript SPA]<br/><br/>Виконує ланцюжок перевірок у браузері<br/>з вбудованим root public key"]
        console["<b>Owner Console</b><br/>[Container: TypeScript SPA]<br/><br/>Кабінет власника<br/>системи-інтегратора"]
        gateway["<b>API Gateway</b><br/>[Container: nginx]<br/><br/>TLS 1.3 termination, rate limiting за IP,<br/>proxy_cache, маршрутизація"]
        core["<b>Core API</b><br/>[Container: Node.js, NestJS]<br/><br/>generate / roll / reveal, конфігурації<br/>моделей, реєстр, /verify"]
        onb["<b>Onboarding Service</b><br/>[Container: Node.js, NestJS]<br/><br/>Генерація, сертифікація та<br/>відкликання ключів підпису"]
        pg[("<b>PostgreSQL Primary</b><br/>[Container: PostgreSQL 16]<br/><br/>Seed-пари, операції, конфігурації<br/>моделей, сертифікати")]
        pgr[("<b>PostgreSQL Replica</b><br/>[Container: PostgreSQL 16]<br/><br/>Читання реєстру,<br/>резерв для failover")]
        redis[("<b>Redis</b><br/>[Container: Redis 7]<br/><br/>Лічильники rate limiting<br/>на API-ключ")]
        vault["<b>Vault</b><br/>[Container: HashiCorp Vault, Transit, Raft]<br/><br/>Ключі Ed25519 і AES-256-GCM;<br/>sign / encrypt / decrypt"]
        obs["<b>Observability Stack</b><br/>[Container: Prometheus, Grafana, Jaeger]<br/><br/>Метрики, трасування, тривоги"]
    end

    integrator -- "API-виклики<br/><i>[REST / HTTPS (TLS 1.3), API key]</i>" --> gateway
    verifier -- "Завантаження SPA і даних<br/><i>[HTTPS]</i>" --> cdn
    cdn <-- "Статичні файли SPA <i>[HTTPS]</i>;<br/>читання реєстру <i>[REST / HTTPS, JSON]</i>" --> verifierApp
    cdn -- "Запити при відсутності в кеші<br/><i>[REST / HTTPS]</i>" --> gateway
    owner -- "Робота в кабінеті<br/><i>[HTTPS]</i>" --> console
    console -- "Вхід<br/><i>[OIDC Authorization Code + PKCE / HTTPS]</i>" --> idp
    console -- "Керування ключами та моделями<br/><i>[REST / HTTPS, Bearer JWT]</i>" --> gateway
    admin -- "Онбординг<br/><i>[HTTPS, mTLS]</i>" --> onb
    gateway -- "Проксіювання запитів<br/><i>[REST / HTTP, внутрішня мережа]</i>" --> core
    core -- "JWKS<br/><i>[HTTPS]</i>" --> idp
    core -- "Транзакції, SELECT … FOR UPDATE<br/><i>[SQL / TCP 5432, TLS]</i>" --> pg
    core -- "Читання реєстру<br/><i>[SQL / TCP 5432, TLS]</i>" --> pgr
    pg -- "Потокова реплікація<br/><i>[PostgreSQL streaming replication / TCP]</i>" --> pgr
    core -- "INCR / EXPIRE лічильників<br/><i>[RESP / TCP 6379]</i>" --> redis
    core -- "sign, encrypt, decrypt<br/><i>[REST / HTTPS (TLS 1.3), AppRole]</i>" --> vault
    onb -- "Створення ключів, підпис root-ключем<br/><i>[REST / HTTPS (TLS 1.3), AppRole]</i>" --> vault
    onb -- "Запис CertifiedKey<br/><i>[SQL / TCP 5432, TLS]</i>" --> pg
    obs -- "Збір метрик<br/><i>[Prometheus scrape / HTTP /metrics]</i>" --> core
    core -- "Трасування<br/><i>[OTLP / gRPC]</i>" --> obs

    classDef person fill:#08427b,stroke:#052e56,color:#ffffff
    classDef external fill:#8a8a8a,stroke:#6b6b6b,color:#ffffff
    classDef container fill:#438dd5,stroke:#2e6295,color:#ffffff
    classDef boundary fill:none,stroke:#8a8a8a,stroke-dasharray:6 4
    class owner,verifier,admin person
    class integrator,cdn,idp external
    class verifierApp,console,gateway,core,onb,pg,pgr,redis,vault,obs container
    class pt boundary
```

**Опис контейнерів**

| Контейнер | Технологія | Відповідальність | Трасування |
|---|---|---|---|
| Verifier Web App | TypeScript SPA, статичні файли через CDN | Незалежна перевірка в браузері; root public key вбудовано в код | [SRS-FUN-22](srs.md#srs-fun-22) |
| Owner Console | TypeScript SPA | Кабінет власника: API-ключі, моделі, політика seed-пар | [SRS-NFR-SEC-03](srs.md#srs-nfr-sec-03) |
| API Gateway | nginx | Єдина точка входу: TLS 1.3, ліміт запитів за IP, кешування відповідей реєстру | [SRS-NFR-SEC-01](srs.md#srs-nfr-sec-01), [SRS-NFR-SEC-05](srs.md#srs-nfr-sec-05), [SRS-NFR-PERF-02](srs.md#srs-nfr-perf-02) |
| Core API | Node.js, NestJS | Життєвий цикл seed-пар, генерація результатів, конфігурації моделей, реєстр, верифікація | [SRS-FUN-04](srs.md#srs-fun-04) … [SRS-FUN-21](srs.md#srs-fun-21), [SRS-FUN-23](srs.md#srs-fun-23) … [SRS-FUN-25](srs.md#srs-fun-25) |
| Onboarding Service | Node.js, NestJS | Єдиний контейнер з доступом до root-ключа | [SRS-FUN-01](srs.md#srs-fun-01) … [SRS-FUN-03](srs.md#srs-fun-03), [SRS-NFR-SEC-04](srs.md#srs-nfr-sec-04) |
| PostgreSQL Primary / Replica | PostgreSQL 16 | Транзакційне сховище; репліка обслуговує читання реєстру і є резервом | [SRS-FUN-14](srs.md#srs-fun-14), [SRS-NFR-REL-04](srs.md#srs-nfr-rel-04) |
| Redis | Redis 7 | Спільні лічильники ліміту запитів для всіх реплік Core API | [SRS-NFR-SEC-05](srs.md#srs-nfr-sec-05) |
| Vault | HashiCorp Vault (Transit, Raft) | Ключі та криптографічні операції без видачі ключів застосунку | [SRS-FUN-01](srs.md#srs-fun-01), [SRS-FUN-09](srs.md#srs-fun-09), [SRS-FUN-13](srs.md#srs-fun-13), [ADR-001](adr/0001-choice-of-technology.md) |
| Observability Stack | Prometheus, Grafana, Jaeger | Метрики RED, трасування, тривоги | [SRS-NFR-OBS-01](srs.md#srs-nfr-obs-01) |

**Протоколи взаємодії.** Зовнішній трафік проходить лише через API Gateway по HTTPS (TLS 1.3). Усередині периметра Core API звертається до PostgreSQL по SQL / TCP з TLS, до Redis по RESP / TCP, до Vault по REST / HTTPS з автентифікацією AppRole. Метрики збираються Prometheus за моделлю pull, траси надсилаються за протоколом OTLP / gRPC.

**Розділення Core API та Onboarding Service.** Кореневий ключ доступний лише Onboarding Service через окрему політику Vault; Core API, що обробляє публічний трафік, не має прав на операції з цим ключем ([SRS-NFR-SEC-04](srs.md#srs-nfr-sec-04)). Компрометація Core API не дає змоги сертифікувати сторонній ключ.

**Відсутність брокера повідомлень.** Генерація результату синхронна за моделлю довіри: система-інтегратор очікує підписаний результат у відповіді на запит. Асинхронних потоків на критичному шляху немає, тому брокер повідомлень не вводиться.

---

<a id="diagram-level3"></a>
## 2.2 Компонентне моделювання критичного сервісу системи (Core API)

Для декомпозиції обрано контейнер **Core API**: він виконує всі криптографічні обчислення на критичному шляху, транзакційну обробку операцій і ланцюжок верифікації.

```mermaid
---
title: Core API (NestJS) – Component Diagram (C4 Level 3)
config:
  layout: elk
  elk:
    layeringStrategy: LONGEST_PATH_SOURCE
  flowchart:
    curve: linear
    wrappingWidth: 320
---
flowchart TB
    gateway["<b>API Gateway</b><br/>[Container: nginx]"]

    subgraph core["Core API [Container: Node.js, NestJS]"]
        pipeline["<b>Request Pipeline</b><br/>[Component: NestJS Middleware, Interceptors]<br/><br/>Correlation ID, структуроване логування,<br/>метрики RED, OpenTelemetry spans"]
        apiKeyGuard["<b>ApiKeyGuard</b><br/>[Component: NestJS Guard]<br/><br/>Перевірка API-ключа,<br/>визначення platformId"]
        jwtGuard["<b>JwtAuthGuard, RolesGuard</b><br/>[Component: NestJS Guard]<br/><br/>Перевірка JWT за JWKS,<br/>RBAC для кабінету"]
        throttler["<b>ThrottlerGuard</b><br/>[Component: NestJS Guard, Redis storage]<br/><br/>Ліміт запитів на API-ключ"]
        validation["<b>ValidationPipe</b><br/>[Component: class-validator DTO]<br/><br/>Валідація тіла запиту<br/>і формату client_seed"]
        errors["<b>GlobalExceptionFilter</b><br/>[Component: NestJS ExceptionFilter]<br/><br/>Перетворення доменних<br/>помилок на HTTP-коди"]

        seedCtl["<b>SeedPairController</b><br/>[Component: REST controller]<br/><br/>POST /generate, POST /reveal"]
        rollCtl["<b>RollController</b><br/>[Component: REST controller]<br/><br/>POST /roll"]
        modelCtl["<b>ModelConfigController</b><br/>[Component: REST controller]<br/><br/>POST /models"]
        registryCtl["<b>RegistryController</b><br/>[Component: REST controller]<br/><br/>GET /plays, /seed-pairs,<br/>/models, /keys"]
        verifyCtl["<b>VerifyController</b><br/>[Component: REST controller]<br/><br/>GET /verify"]

        seedSvc["<b>SeedPairService</b><br/>[Component: Application service]<br/><br/>Створення та розкриття seed-пар"]
        rollSvc["<b>RollService</b><br/>[Component: Application service]<br/><br/>Оркестрація транзакції roll"]
        modelSvc["<b>ModelConfigService</b><br/>[Component: Application service]<br/><br/>Валідація, комітмент,<br/>версіонування моделей"]
        registrySvc["<b>RegistryQueryService</b><br/>[Component: Application service]<br/><br/>Читання публічного реєстру"]
        verifySvc["<b>VerificationService</b><br/>[Component: Application service]<br/><br/>Ланцюжок дев'яти перевірок"]

        engine["<b>FairnessEngine</b><br/>[Component: Domain service]<br/><br/>HMAC-SHA256 і rejection sampling"]
        adapters["<b>AdapterRegistry</b><br/>[Component: Domain, Strategy pattern]<br/><br/>Адаптери моделей:<br/>Case, Dice, Coinflip, Roulette"]
        canon["<b>Canonicalizer</b><br/>[Component: Domain, RFC 8785]<br/><br/>Канонізація та SHA-256 payload"]
        ports["<b>Ports</b><br/>[Component: TypeScript interfaces]<br/><br/>SigningPort, SeedCipherPort, UnitOfWork,<br/>Repository-інтерфейси"]

        vaultAdapter["<b>VaultTransitAdapter</b><br/>[Component: node-vault]<br/><br/>Реалізує SigningPort і SeedCipherPort,<br/>таймаут 2 с"]
        pgAdapter["<b>PostgresUnitOfWork, Repositories</b><br/>[Component: TypeORM QueryRunner]<br/><br/>Транзакції, SELECT … FOR UPDATE"]
        readAdapter["<b>RegistryReadRepository</b><br/>[Component: TypeORM]<br/><br/>Запити лише на читання до репліки"]
    end

    idp["<b>Identity Provider</b><br/>[Software System: OIDC]"]
    redis[("<b>Redis</b><br/>[Container: Redis 7]")]
    vault["<b>Vault</b><br/>[Container: HashiCorp Vault Transit]"]
    pg[("<b>PostgreSQL Primary</b><br/>[Container: PostgreSQL 16]")]
    pgr[("<b>PostgreSQL Replica</b><br/>[Container: PostgreSQL 16]")]

    gateway -- "HTTP-запит<br/><i>[REST / HTTP]</i>" --> pipeline
    pipeline -- "Маршрути інтегратора<br/><i>[NestJS lifecycle]</i>" --> apiKeyGuard
    pipeline -- "Маршрути кабінету<br/><i>[NestJS lifecycle]</i>" --> jwtGuard
    pipeline -- "Публічні маршрути<br/><i>[NestJS lifecycle]</i>" --> registryCtl
    pipeline -- "Публічні маршрути<br/><i>[NestJS lifecycle]</i>" --> verifyCtl
    apiKeyGuard -- "Наступний guard<br/><i>[NestJS lifecycle]</i>" --> throttler
    throttler -- "INCR / EXPIRE<br/><i>[RESP / TCP]</i>" --> redis
    jwtGuard -- "JWKS<br/><i>[HTTPS]</i>" --> idp
    throttler -- "Запит до DTO<br/><i>[NestJS lifecycle]</i>" --> validation
    jwtGuard -- "Запит до DTO<br/><i>[NestJS lifecycle]</i>" --> validation
    validation -- "Валідований DTO<br/><i>[Method call]</i>" --> rollCtl
    validation -- "Валідований DTO<br/><i>[Method call]</i>" --> seedCtl
    validation -- "Валідований DTO<br/><i>[Method call]</i>" --> modelCtl

    rollCtl -- "Виклик use case<br/><i>[DI, constructor injection]</i>" --> rollSvc
    seedCtl -- "Виклик use case<br/><i>[DI, constructor injection]</i>" --> seedSvc
    modelCtl -- "Виклик use case<br/><i>[DI, constructor injection]</i>" --> modelSvc
    registryCtl -- "Виклик use case<br/><i>[DI, constructor injection]</i>" --> registrySvc
    verifyCtl -- "Виклик use case<br/><i>[DI, constructor injection]</i>" --> verifySvc
    rollCtl -- "Доменні винятки<br/><i>[NestJS exception layer]</i>" --> errors

    rollSvc -- "Обчислення числа<br/><i>[Method call]</i>" --> engine
    rollSvc -- "Інтерпретація числа<br/><i>[Strategy]</i>" --> adapters
    rollSvc -- "Хеш payload<br/><i>[Method call]</i>" --> canon
    rollSvc -- "Транзакція, підпис, розшифрування<br/><i>[Interface call, DIP]</i>" --> ports
    seedSvc -- "Транзакція, шифрування, підпис<br/><i>[Interface call, DIP]</i>" --> ports
    modelSvc -- "Валідація конфігурації<br/><i>[Strategy]</i>" --> adapters
    modelSvc -- "Хеш конфігурації<br/><i>[Method call]</i>" --> canon
    modelSvc -- "Збереження, підпис<br/><i>[Interface call, DIP]</i>" --> ports
    registrySvc -- "Читання реєстру<br/><i>[Interface call, DIP]</i>" --> ports
    verifySvc -- "Перерахунок результату<br/><i>[Method call]</i>" --> engine
    verifySvc -- "Перевірка відображення<br/><i>[Strategy]</i>" --> adapters
    verifySvc -- "Перевірка хешів<br/><i>[Method call]</i>" --> canon
    verifySvc -- "Читання даних<br/><i>[Interface call, DIP]</i>" --> ports

    vaultAdapter -. "implements<br/><i>[Dependency Inversion]</i>" .-> ports
    pgAdapter -. "implements<br/><i>[Dependency Inversion]</i>" .-> ports
    readAdapter -. "implements<br/><i>[Dependency Inversion]</i>" .-> ports
    vaultAdapter -- "sign, encrypt, decrypt<br/><i>[REST / HTTPS, AppRole]</i>" --> vault
    pgAdapter -- "Транзакції<br/><i>[SQL / TCP 5432]</i>" --> pg
    readAdapter -- "SELECT<br/><i>[SQL / TCP 5432]</i>" --> pgr

    classDef component fill:#85bbf0,stroke:#5d82a8,color:#000000
    classDef container fill:#438dd5,stroke:#2e6295,color:#ffffff
    classDef external fill:#8a8a8a,stroke:#6b6b6b,color:#ffffff
    classDef boundary fill:none,stroke:#8a8a8a,stroke-dasharray:6 4
    class pipeline,apiKeyGuard,jwtGuard,throttler,validation,errors,seedCtl,rollCtl,modelCtl,registryCtl,verifyCtl,seedSvc,rollSvc,modelSvc,registrySvc,verifySvc,engine,adapters,canon,ports,vaultAdapter,pgAdapter,readAdapter component
    class gateway,redis,vault,pg,pgr container
    class idp external
    class core boundary
```

**Шари та залежності.** Схема відповідає принципам Clean Architecture: залежності спрямовані всередину, від вхідного шару до доменного ядра.

| Шар | Компоненти | Правило залежності |
|---|---|---|
| Вхідний (Inbound) | Request Pipeline, Guards, ValidationPipe, Controllers, GlobalExceptionFilter | Контролери викликають лише application-сервіси; доступу до репозиторіїв і Vault не мають |
| Застосунку (Application) | SeedPairService, RollService, ModelConfigService, RegistryQueryService, VerificationService | Оркеструють use case; працюють з інфраструктурою лише через інтерфейси Ports |
| Домену (Domain) | FairnessEngine, AdapterRegistry, Canonicalizer, Ports | Чисті функції без залежностей від NestJS, БД і мережі |
| Інфраструктури (Outbound) | VaultTransitAdapter, PostgresUnitOfWork, RegistryReadRepository | Реалізують інтерфейси Ports (Dependency Inversion) і підставляються через DI-контейнер NestJS |

**Опис компонентів**

| Компонент | Роль | Взаємодія | Трасування |
|---|---|---|---|
| Request Pipeline | Correlation ID, логування без секретів, метрики RED, спани OpenTelemetry | NestJS Middleware та Interceptors | [SRS-NFR-OBS-01](srs.md#srs-nfr-obs-01), [SRS-NFR-SEC-07](srs.md#srs-nfr-sec-07) |
| ApiKeyGuard | Перевіряє SHA-256 хеш API-ключа, встановлює `platformId` у контекст запиту | NestJS Guard | [SRS-FUN-23](srs.md#srs-fun-23), [SRS-NFR-SEC-02](srs.md#srs-nfr-sec-02) |
| JwtAuthGuard, RolesGuard | Перевіряють JWT за JWKS Identity Provider і роль користувача кабінету | NestJS Guard | [SRS-NFR-SEC-03](srs.md#srs-nfr-sec-03) |
| ThrottlerGuard | Ліміт запитів на API-ключ зі спільними лічильниками в Redis | NestJS Guard, RESP / TCP | [SRS-NFR-SEC-05](srs.md#srs-nfr-sec-05) |
| ValidationPipe | Валідує DTO; невалідні запити отримують `400` до виконання бізнес-логіки | class-validator | [SRS-FUN-04](srs.md#srs-fun-04) |
| GlobalExceptionFilter | Перетворює доменні помилки (`NONCE_MISMATCH`, `SEED_PAIR_CLOSED`, `VAULT_UNAVAILABLE`) на HTTP-коди без розкриття внутрішніх деталей | NestJS ExceptionFilter | [SRS-NFR-REL-03](srs.md#srs-nfr-rel-03) |
| RollService | Відкриває транзакцію через UnitOfWork, блокує seed-пару, викликає FairnessEngine, адаптер, Canonicalizer, SigningPort, зберігає операцію | DI, інтерфейси Ports | [SRS-FUN-11](srs.md#srs-fun-11) … [SRS-FUN-16](srs.md#srs-fun-16) |
| SeedPairService | Створює seed-пару, шифрує seed, розкриває пару з `RevealRecord` | DI, інтерфейси Ports | [SRS-FUN-08](srs.md#srs-fun-08) … [SRS-FUN-10](srs.md#srs-fun-10), [SRS-FUN-17](srs.md#srs-fun-17), [SRS-FUN-18](srs.md#srs-fun-18) |
| ModelConfigService | Валідує, канонізує, підписує й версіонує конфігурації | DI, Strategy | [SRS-FUN-04](srs.md#srs-fun-04) … [SRS-FUN-07](srs.md#srs-fun-07) |
| RegistryQueryService | Надає дані реєстру лише на читання | DI, інтерфейси Ports | [SRS-FUN-19](srs.md#srs-fun-19) |
| VerificationService | Виконує ланцюжок перевірок тим самим доменним кодом, що й генерація | DI | [SRS-FUN-20](srs.md#srs-fun-20), [SRS-FUN-21](srs.md#srs-fun-21) |
| FairnessEngine | HMAC-SHA256 і rejection sampling | Чиста функція | [SRS-FUN-11](srs.md#srs-fun-11), [SRS-NFR-COR-01](srs.md#srs-nfr-cor-01) |
| AdapterRegistry | Вибір адаптера за типом моделі (Strategy) | Чиста функція | [SRS-FUN-12](srs.md#srs-fun-12) |
| Canonicalizer | RFC 8785 і SHA-256 | Чиста функція | [SRS-FUN-06](srs.md#srs-fun-06), [SRS-FUN-13](srs.md#srs-fun-13) |
| VaultTransitAdapter | Реалізує `SigningPort` і `SeedCipherPort` через Vault Transit, таймаут 2 с | REST / HTTPS, AppRole | [SRS-FUN-09](srs.md#srs-fun-09), [SRS-FUN-13](srs.md#srs-fun-13), [ADR-001](adr/0001-choice-of-technology.md) |
| PostgresUnitOfWork, Repositories | Транзакції з `SELECT … FOR UPDATE`, `lock_timeout`, обмеження `UNIQUE(seedPairId, nonce)` | SQL / TCP | [SRS-FUN-14](srs.md#srs-fun-14), [SRS-NFR-REL-02](srs.md#srs-nfr-rel-02) |
| RegistryReadRepository | Запити до репліки PostgreSQL | SQL / TCP | [SRS-NFR-PERF-02](srs.md#srs-nfr-perf-02) |

**Інверсія залежностей.** RollService не знає про Vault і TypeORM: він залежить від інтерфейсів `SigningPort`, `SeedCipherPort` та `UnitOfWork`. Конкретні реалізації реєструються в модулі NestJS як провайдери (`{ provide: SIGNING_PORT, useClass: VaultTransitAdapter }`). Це дозволяє тестувати доменне ядро з in-memory реалізаціями портів і замінити сховище ключів без змін бізнес-логіки ([ADR-001](adr/0001-choice-of-technology.md), наслідки).

---

## 2.3 Документування архітектурних рішень (Architecture Decision Records)

| ADR | Рішення | Статус |
|---|---|---|
| [ADR-001](adr/0001-choice-of-technology.md) | HashiCorp Vault (Transit Secrets Engine) як сховище ключів і виконавець криптографічних операцій | Approved |
