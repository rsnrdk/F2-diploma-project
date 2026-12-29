import { type ExecutionContext, Injectable } from '@nestjs/common';
import { normalizeIp } from '@nestjs/throttler';
import type { Request } from 'express';
import { rejectRateLimited } from './rate-limit.guard';
import { RateLimitStorage } from './rate-limit.storage';
import { RateLimits } from './rate-limits';

const WINDOW_MS = 60_000;
const NAME = 'bad-key';

/** Обмежує з одного IP запити з неправильним API-ключем: кожен може коштувати запиту до бази */
@Injectable()
export class BadKeyLimit {
  constructor(
    private readonly storage: RateLimitStorage,
    private readonly limits: RateLimits,
  ) {}

  /** 429, якщо з цього IP уже забагато невдалих спроб */
  async assertAllowed(context: ExecutionContext): Promise<void> {
    const seconds = await this.storage.blockedFor(
      keyOf(context),
      this.limits.badKeyPerMinute,
    );
    if (seconds > 0) {
      rejectRateLimited(context, seconds);
    }
  }

  /** Рахує невдалу спробу. Понад ліміт – 429 */
  async countFailure(context: ExecutionContext): Promise<void> {
    const { isBlocked, timeToBlockExpire } = await this.storage.increment(
      keyOf(context),
      WINDOW_MS,
      this.limits.badKeyPerMinute,
      WINDOW_MS,
      NAME,
    );
    if (isBlocked) {
      rejectRateLimited(context, timeToBlockExpire);
    }
  }
}

function keyOf(context: ExecutionContext): string {
  const { ip } = context.switchToHttp().getRequest<Request>();
  return `${NAME}:${normalizeIp(ip ?? '')}`;
}
