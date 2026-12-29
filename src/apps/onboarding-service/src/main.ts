import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { MetricsServer } from '@pfaas/metrics';
import { Logger as NestjsPinoLogger } from 'nestjs-pino';
import { AppModule } from './app/app.module';

// Порт за замовчуванням (контракт портів: core-api 3000, onboarding-service 3001,
// draws-api 3100, draws-worker 3101). Змінна оточення ONBOARDING_SERVICE_PORT має пріоритет.
const DEFAULT_PORT = 3001;
const DEFAULT_METRICS_PORT = 4001; // порт застосунку + 1000

// Сервіс адміністратора: без явного дозволу його видно лише з цього комп'ютера. У контейнері
// задають ONBOARDING_SERVICE_HOST=0.0.0.0, а порт назовні не публікують
const DEFAULT_HOST = '127.0.0.1';

async function bootstrap() {
  // bufferLogs: стартові повідомлення Nest чекають, поки підключиться pino,
  // і теж виходять у JSON, а не в стандартному форматі Nest
  const app = await NestFactory.create(AppModule, { bufferLogs: true });
  // Увесь Nest (і Logger з @nestjs/common) тепер пише через pino
  app.useLogger(app.get(NestjsPinoLogger));

  // Коректна зупинка: на SIGTERM (docker stop, деплой) Nest перестає приймати
  // запити й викликає onModuleDestroy / onApplicationShutdown у модулях -
  // у Ф2 там закриватимуться з'єднання з БД.
  app.enableShutdownHooks();

  // Глобального префікса немає: маршрути такі, як у документації
  // (POST /roll, GET /health/live), а /core/ чи /draws/ додає nginx.
  // Number(): нечислове значення порту (напр. abc) дасть NaN, і listen() впаде
  // з помилкою ERR_SOCKET_BAD_PORT ще на старті - а не тихо відкриє щось не те.
  const port = Number(process.env.ONBOARDING_SERVICE_PORT || DEFAULT_PORT);
  const host = process.env.ONBOARDING_SERVICE_HOST || DEFAULT_HOST;
  await app.listen(port, host);
  await app
    .get(MetricsServer)
    .listen(
      Number(
        process.env.ONBOARDING_SERVICE_METRICS_PORT || DEFAULT_METRICS_PORT,
      ),
    );

  // Set when Nx waits for this server to be ready
  if (process.env.NX_READY_SIGNAL_SOCKET) {
    try {
      // Function keeps TypeScript and bundlers from rewriting or bundling the import
      const load = new Function('s', 'return import(s)') as (
        s: string,
      ) => Promise<{ emitReadySignal(server: unknown): boolean }>;
      (await load('@nx/js/ready-signal')).emitReadySignal(app.getHttpServer());
    } catch {
      // @nx/js isn't installed
    }
  }

  Logger.log(
    `Listening on http://${host}:${port}`,
    'Bootstrap: onboarding-service',
  );
}

bootstrap().catch((error: unknown) => {
  Logger.error(
    'Application failed to start',
    error instanceof Error ? error.stack : String(error),
    'Bootstrap: onboarding-service',
  );
  process.exit(1);
});
