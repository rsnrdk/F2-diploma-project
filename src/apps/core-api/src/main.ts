import { Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import type { NestExpressApplication } from '@nestjs/platform-express';
import { MetricsServer } from '@pfaas/metrics';
import { Logger as NestjsPinoLogger } from 'nestjs-pino';
import { AppModule } from './app/app.module';
import { configureHttp } from './app/http-options';

const DEFAULT_PORT = 3000;
const DEFAULT_METRICS_PORT = 4000; // порт застосунку + 1000

async function bootstrap() {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: true,
  });

  app.useLogger(app.get(NestjsPinoLogger));

  configureHttp(app);

  app.enableShutdownHooks();

  const port = Number(process.env.CORE_API_PORT || DEFAULT_PORT);
  await app.listen(port);
  await app
    .get(MetricsServer)
    .listen(Number(process.env.CORE_API_METRICS_PORT || DEFAULT_METRICS_PORT));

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

  Logger.log(`Listening on http://localhost:${port}`, 'Bootstrap: core-api');
}

bootstrap().catch((error: unknown) => {
  Logger.error(
    'Application failed to start',
    error instanceof Error ? error.stack : String(error),
    'Bootstrap: core-api',
  );
  process.exit(1);
});
