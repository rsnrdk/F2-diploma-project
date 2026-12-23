import {
  type ExecutionContext,
  HttpException,
  HttpStatus,
  Injectable,
} from '@nestjs/common';
import { ThrottlerGuard, type ThrottlerLimitDetail } from '@nestjs/throttler';
import type { Response } from 'express';

/**
 * Рахує запит і відмовляє, якщо їх забагато. Правила – в rate-limit.module.ts.
 * Діє на всі маршрути після ApiKeyGuard (app.module.ts)
 */
@Injectable()
export class RateLimitGuard extends ThrottlerGuard {
  protected override async throwThrottlingException(
    context: ExecutionContext,
    detail: ThrottlerLimitDetail,
  ): Promise<void> {
    rejectRateLimited(context, detail.timeToBlockExpire);
  }
}

/** 429 RATE_LIMITED: повторити можна через Retry-After секунд (11 §6) */
export function rejectRateLimited(
  context: ExecutionContext,
  retryAfterSeconds: number,
): never {
  const response = context.switchToHttp().getResponse<Response>();
  response.setHeader('Retry-After', String(retryAfterSeconds));
  throw new HttpException(
    {
      statusCode: HttpStatus.TOO_MANY_REQUESTS,
      code: 'RATE_LIMITED',
      message: 'Too many requests',
    },
    HttpStatus.TOO_MANY_REQUESTS,
  );
}
