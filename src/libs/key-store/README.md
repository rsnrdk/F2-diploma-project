# key-store

Доступ до сховища ключів (`10-Vault_Storage.md`): підпис Ed25519, шифрування `server_seed`,
створення ключів платформ. Приватні ключі сховище не покидають.

| Порт                  | Хто використовує     | Навіщо                                    |
| --------------------- | -------------------- | ----------------------------------------- |
| `SigningPort`         | обидва сервіси ядра  | `sign`, `signBatch`                       |
| `SeedCipherPort`      | `core-api`           | `encryptSeed`, `decryptSeed`              |
| `KeyProvisioningPort` | `onboarding-service` | `createSigningKey` – ключ нової платформи |
| `KeyStoreHealth`      | обидва сервіси ядра  | `isHealthy` – для `/health/ready`         |

Реалізації:

- `InMemoryKeyStore` з `@pfaas/key-store/testing` – лише для тестів, ключі живуть у пам'яті
  процесу. Імпорт із робочого коду забороняє ESLint;
- `VaultKeyStore` – HashiCorp Vault Transit. Сервіс під'єднує його так:

```ts
imports: [VaultModule.forRoot('core-api')]; // або 'onboarding-service'
```

Кожен сервіс отримує лише ті порти, на які має права у Vault (`infra/vault/policies`).

| Змінна                                                   | За замовчуванням        | Опис                             |
| -------------------------------------------------------- | ----------------------- | -------------------------------- |
| `VAULT_ADDR`                                             | `http://127.0.0.1:8200` | Адреса Vault                     |
| `VAULT_TIMEOUT_MS`                                       | `2000`                  | Скільки чекати на відповідь      |
| `CORE_API_VAULT_ROLE_ID`, `CORE_API_VAULT_SECRET_ID`     | –                       | AppRole для `core-api`           |
| `ONBOARDING_VAULT_ROLE_ID`, `ONBOARDING_VAULT_SECRET_ID` | –                       | AppRole для `onboarding-service` |

Облікові дані друкує `npm run vault:credentials`, сам Vault налаштовує `npm run vault:init`
(скрипти – в `infra/vault`).

Токен Vault поновлюється сам. Якщо Vault недоступний, сервіс однаково стартує й повторює вхід
у фоні. Операції тим часом кидають `KeyStoreUnavailableError`, без повторів: повторює платформа.

Для тестів `startVault()` з `@pfaas/key-store/testing` піднімає справжній Vault у контейнері й
налаштовує його тими самими скриптами.

Обидві реалізації проходять той самий набір тестів: `src/testing/key-store.contract.ts`.

```bash
npx nx test key-store
npx nx test-integration key-store    # зі справжнім Vault (потрібен Docker)
```
