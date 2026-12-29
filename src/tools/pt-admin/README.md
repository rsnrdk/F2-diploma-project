# pt-admin

Команди адміністратора PFaaS: платформи, їхні ключі підпису й API-ключі. Як користуватися – у README
репозиторію, розділ «Платформи й ключі», або:

```bash
npx nx build pt-admin
node dist/tools/pt-admin/main.js --help
```

Це лише клієнт HTTP API `onboarding-service`. Правил тут немає: їх перевіряє сервіс.

| Файл                    | Що в ньому                           |
| ----------------------- | ------------------------------------ |
| `lib/commands.ts`       | Усі команди: аргументи, опис, дія    |
| `lib/cli.ts`            | Розбір рядка, довідка, коди виходу   |
| `lib/onboarding-api.ts` | Запити до сервісу й пояснення відмов |

```bash
npx nx test pt-admin
npx nx test-integration pt-admin    # зібрана програма проти справжнього сервісу (потрібен Docker)
```
