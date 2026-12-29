import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { ApiKeyEntity, hashApiKey, PlatformEntity } from '@pfaas/core-db';
import type { Request, Response } from 'express';
import { IsNull, Repository } from 'typeorm';
import { BadKeyLimit } from '../rate-limit/bad-key-limit';
import { IS_PUBLIC } from './public.decorator';

/** Платформа, якій належить API-ключ */
export type AuthenticatedPlatform = Pick<
  PlatformEntity,
  'platformId' | 'requestsPerSecond'
>;

/** Запит, який пройшов ApiKeyGuard. На публічних маршрутах платформи немає */
export interface AuthenticatedRequest extends Request {
  platform?: AuthenticatedPlatform;
}

// Схема "Bearer" нечутлива до регістру (RFC 7235), сам ключ – чутливий
const BEARER = /^Bearer +(\S+)$/i;

/**
 * Перевіряє API-ключ і визначає за ним платформу (04, 05 крок 2).
 *
 * Діє на всі маршрути (APP_GUARD в app.module.ts), крім @Public().
 * Ключ щоразу шукається в базі: відкликаний перестає діяти з наступного ж запиту
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  /**
   * Хеші ключів, які вже спрацювали в цій репліці. Доступу вони не дають, лише звільняють
   * від ліміту невдалих спроб: інакше сервер зі старим, відкликаним ключем заблокував би
   * решту серверів платформи, що виходять в інтернет з тієї самої адреси
   */
  private readonly provenKeys = new Set<string>();

  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(ApiKeyEntity)
    private readonly apiKeys: Repository<ApiKeyEntity>,
    private readonly badKeyLimit: BadKeyLimit,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) {
      return true;
    }

    const http = context.switchToHttp();
    const request = http.getRequest<AuthenticatedRequest>();
    const keyHash = readKeyHash(request.headers.authorization);
    if (keyHash === null || !this.provenKeys.has(keyHash)) {
      await this.badKeyLimit.assertAllowed(context);
    }

    const platform =
      keyHash === null ? undefined : await this.findPlatform(keyHash);
    if (platform === undefined) {
      await this.badKeyLimit.countFailure(context);
      http.getResponse<Response>().setHeader('WWW-Authenticate', 'Bearer');
      // Одна відповідь на всі випадки: чи ключ невідомий, чи відкликаний – не кажемо
      throw new UnauthorizedException('Invalid API key');
    }

    request.platform = platform;
    return true;
  }

  /** Ліміт запитів платформи береться тим самим запитом до бази, що й ключ */
  private async findPlatform(
    keyHash: string,
  ): Promise<AuthenticatedPlatform | undefined> {
    const platform = await this.apiKeys
      .createQueryBuilder('key')
      .innerJoin(
        PlatformEntity,
        'platform',
        'platform.platformId = key.platformId',
      )
      .where({ keyHash, revokedAt: IsNull() })
      .select('platform.platformId', 'platformId')
      .addSelect('platform.requestsPerSecond', 'requestsPerSecond')
      .getRawOne<AuthenticatedPlatform>();
    if (platform === undefined) {
      this.provenKeys.delete(keyHash);
    } else {
      this.provenKeys.add(keyHash);
    }
    return platform;
  }
}

/** Хеш ключа із заголовка Authorization. null – ключа немає або він не нашого формату */
function readKeyHash(authorization: string | undefined): string | null {
  const apiKey = BEARER.exec(authorization ?? '')?.[1];
  return apiKey === undefined ? null : hashApiKey(apiKey);
}
