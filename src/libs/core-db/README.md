# core-db

База `core`: сутності TypeORM, міграції та налаштування з'єднання. Спільна для `core-api` і
`onboarding-service`. Таблиці – `platforms`, `api_keys`, `certified_keys`, `prize_tables`.

```bash
# застосувати міграції до локальної бази (infra/compose)
npx nx run core-migrate:run
# тести на справжньому PostgreSQL у тимчасовому контейнері, потрібен Docker
npx nx run core-db:test-integration
```

Правила:

- схему змінюють лише міграції, `synchronize` вимкнено;
- міграцію, яка вже в `main`, не редагують – додають нову;
- права сервісів видає та сама міграція, що створює таблицю. `DELETE` не має ніхто;
- `status` і `supersededAt` не зберігаються: вони випливають із `revoked_at` та `active_from`;
- час для підписаних даних – лише `databaseTime()`: реплік багато, а годинник бази один.

`@pfaas/core-db/testing` – порожня база для інтеграційних тестів інших проєктів.
