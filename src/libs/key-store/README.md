# key-store

Доступ до сховища ключів (`10-Vault_Storage.md`): підпис Ed25519, шифрування `server_seed`,
створення ключів платформ. Приватні ключі сховище не покидають.

| Порт                  | Хто використовує     | Навіщо                                    |
| --------------------- | -------------------- | ----------------------------------------- |
| `SigningPort`         | обидва сервіси ядра  | `sign`, `signBatch`                       |
| `SeedCipherPort`      | `core-api`           | `encryptSeed`, `decryptSeed`              |
| `KeyProvisioningPort` | `onboarding-service` | `createSigningKey` – ключ нової платформи |

Реалізації:

- `InMemoryKeyStore` з `@pfaas/key-store/testing` – лише для тестів, ключі живуть у пам'яті
  процесу. Імпорт із робочого коду забороняє ESLint;
- Vault Transit – крок 5 фази Ф2.

Кожна реалізація проходить той самий набір тестів: `src/testing/key-store.contract.ts`.

```bash
npx nx test key-store
```
