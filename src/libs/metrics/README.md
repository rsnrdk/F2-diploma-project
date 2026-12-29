# metrics

Метрики Prometheus для застосунків NestJS (`11` §9). Підключення:

```ts
// app.module.ts
imports: [MetricsModule]; // потрібне з'єднання TypeORM: модуль стежить за його пулом
// main.ts, після app.listen()
await app.get(MetricsServer).listen(4000);
```

Одразу є: тривалість HTTP-запитів, пул бази, стан процесу. Своя метрика – у будь-якому сервісі:

```ts
constructor(registry: Registry) {
  this.rolls = new Counter({ name: 'rolls_total', help: '…', labelNames: ['platform_id'], registers: [registry] });
}
```

Правила:

- у мітках – лише значення з короткого списку, ніколи не адреса, id запиту чи `keyId`: кожне нове
  значення – ще один ряд чисел у пам'яті;
- жодних секретів: сторінку метрик читає інша програма;
- `collect()` не кидає винятків і не чекає довго: одна зламана метрика забирає з собою решту.

```bash
npx nx test metrics
```
