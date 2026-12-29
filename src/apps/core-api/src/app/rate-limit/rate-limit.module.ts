import {
  type ExecutionContext,
  Module,
  type OnModuleInit,
} from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import type { Express } from 'express';
import type {
  AuthenticatedPlatform,
  AuthenticatedRequest,
} from '../auth/api-key.guard';
import { BadKeyLimit } from './bad-key-limit';
import { RateLimitGuard } from './rate-limit.guard';
import { RateLimitStorage, redisAddressFromEnv } from './rate-limit.storage';
import { RateLimits, rateLimitsFromEnv } from './rate-limits';

/** Чи є в запиту платформа, яку визначив ApiKeyGuard. На публічних маршрутах її немає */
const hasPlatform = (context: ExecutionContext): boolean =>
  context.switchToHttp().getRequest<AuthenticatedRequest>().platform !==
  undefined;

const platformOf = (context: ExecutionContext): AuthenticatedPlatform =>
  context.switchToHttp().getRequest<Required<AuthenticatedRequest>>().platform;

@Module({
  providers: [
    { provide: RateLimits, useFactory: rateLimitsFromEnv },
    {
      provide: RateLimitStorage,
      useFactory: async () => {
        const storage = new RateLimitStorage(redisAddressFromEnv());
        await storage.connect();
        return storage;
      },
    },
  ],
  exports: [RateLimits, RateLimitStorage],
})
class RateLimitStorageModule {}

@Module({
  imports: [
    RateLimitStorageModule,
    ThrottlerModule.forRootAsync({
      imports: [RateLimitStorageModule],
      inject: [RateLimitStorage, RateLimits],
      useFactory: (storage: RateLimitStorage, limits: RateLimits) => ({
        storage,
        setHeaders: false, // Retry-After ставить RateLimitGuard
        // Один лічильник на всі маршрути, а не окремий на кожен
        generateKey: (_context, tracker, name) => `${name}:${tracker}`,
        throttlers: [
          {
            // Ліміт у кожної платформи свій, з бази. Рахуємо на платформу, а не на ключ:
            // другий ключ ліміту не подвоює
            name: 'platform',
            ttl: 1000,
            limit: (context) => platformOf(context).requestsPerSecond,
            skipIf: (context) => !hasPlatform(context),
            getTracker: (_request, context) => platformOf(context).platformId,
          },
          {
            // Рахуємо за IP: це типова поведінка ThrottlerGuard. IPv6 – за мережею /64,
            // бо одному клієнту зазвичай належить вона вся
            name: 'public',
            ttl: 60_000,
            limit: limits.publicPerMinute,
            skipIf: hasPlatform,
          },
        ],
      }),
    }),
  ],
  providers: [RateLimitGuard, BadKeyLimit],
  exports: [RateLimitGuard, BadKeyLimit],
})
export class RateLimitModule implements OnModuleInit {
  constructor(private readonly adapterHost: HttpAdapterHost) {}

  /**
   * За nginx справжній IP клієнта лежить у X-Forwarded-For. Але цей заголовок може написати
   * будь-хто, тому Express вірить йому лише від проксі з цього списку
   */
  onModuleInit(): void {
    const express = this.adapterHost.httpAdapter.getInstance<Express>();
    express.set('trust proxy', process.env['TRUSTED_PROXIES'] || 'loopback');
  }
}
