import { createParamDecorator, type ExecutionContext } from '@nestjs/common';
import type { AuthenticatedRequest } from './api-key.guard';

/**
 * Платформа, якій належить API-ключ запиту:
 *   create(@PlatformId() platformId: string) { ... }
 *
 * Це єдине джерело platformId в core-api. З тіла чи адреси запиту його брати не можна:
 * платформа B діяла б від імені платформи A (03, крок 1)
 */
export const PlatformId = createParamDecorator(
  (_: unknown, context: ExecutionContext): string => {
    const { platform } = context
      .switchToHttp()
      .getRequest<AuthenticatedRequest>();
    if (platform === undefined) {
      throw new Error('@PlatformId() is used on a @Public() route');
    }
    return platform.platformId;
  },
);
