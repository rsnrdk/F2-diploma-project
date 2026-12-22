import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { InjectRepository } from '@nestjs/typeorm';
import { ApiKeyEntity, hashApiKey } from '@pfaas/core-db';
import type { Request, Response } from 'express';
import { IsNull, Repository } from 'typeorm';
import { IS_PUBLIC } from './public.decorator';

/** Запит, який пройшов ApiKeyGuard */
export interface AuthenticatedRequest extends Request {
  platformId?: string;
}

// Схема "Bearer" нечутлива до регістру (RFC 7235), сам ключ – чутливий
const BEARER = /^Bearer +(\S+)$/i;

/**
 * Перевіряє API-ключ і визначає за ним платформу (04, 05 крок 2).
 *
 * Діє на всі маршрути (APP_GUARD в auth.module.ts), крім @Public().
 * Кешу немає навмисно: відкликаний ключ перестає діяти з наступного ж запиту
 */
@Injectable()
export class ApiKeyGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    @InjectRepository(ApiKeyEntity)
    private readonly apiKeys: Repository<ApiKeyEntity>,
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
    const platformId = await this.findPlatform(request.headers.authorization);
    if (platformId === null) {
      http.getResponse<Response>().setHeader('WWW-Authenticate', 'Bearer');
      // Одна відповідь на всі випадки: чи ключ невідомий, чи відкликаний – не кажемо
      throw new UnauthorizedException('Invalid API key');
    }

    request.platformId = platformId;
    return true;
  }

  private async findPlatform(
    authorization: string | undefined,
  ): Promise<string | null> {
    const apiKey = BEARER.exec(authorization ?? '')?.[1];
    const keyHash = apiKey === undefined ? null : hashApiKey(apiKey);
    if (keyHash === null) {
      return null; // не наш формат – базу не турбуємо
    }

    const found = await this.apiKeys.findOneBy({
      keyHash,
      revokedAt: IsNull(),
    });
    return found?.platformId ?? null;
  }
}
