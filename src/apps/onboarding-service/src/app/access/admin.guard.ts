import { createHash, timingSafeEqual } from 'node:crypto';
import {
  type CanActivate,
  type ExecutionContext,
  Injectable,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type { Request, Response } from 'express';
import { IS_PUBLIC } from './public.decorator';

const BEARER = /^Bearer +(\S+)$/i;

/**
 * Пускає лише з токеном адміністратора (роадмап §9). Діє на всі маршрути, крім @Public().
 *
 * Мережа – перший замок (main.ts), токен – другий: у внутрішній мережі є й інші процеси,
 * зокрема core-api. Якщо його зламають, видати сертифікат він однаково не зможе
 */
@Injectable()
export class AdminGuard implements CanActivate {
  private readonly tokenHash = sha256(adminTokenFromEnv());

  constructor(private readonly reflector: Reflector) {}

  canActivate(context: ExecutionContext): boolean {
    const isPublic = this.reflector.getAllAndOverride<boolean | undefined>(
      IS_PUBLIC,
      [context.getHandler(), context.getClass()],
    );
    if (isPublic) {
      return true;
    }

    const http = context.switchToHttp();
    const { authorization } = http.getRequest<Request>().headers;
    const token = BEARER.exec(authorization ?? '')?.[1] ?? '';

    // "===" зупиняється на першій відмінності, і час відповіді підказував би, скільки
    // символів вгадано. timingSafeEqual вимагає однакової довжини – тому порівнюємо хеші
    if (!timingSafeEqual(sha256(token), this.tokenHash)) {
      http.getResponse<Response>().setHeader('WWW-Authenticate', 'Bearer');
      throw new UnauthorizedException('Invalid admin token');
    }
    return true;
  }
}

/** Без токена або з надто коротким сервіс не стартує */
function adminTokenFromEnv(): string {
  const token = process.env['ONBOARDING_ADMIN_TOKEN'] ?? '';
  if (!/^\S{32,}$/.test(token)) {
    throw new Error(
      'ONBOARDING_ADMIN_TOKEN must be at least 32 characters without spaces (npm run admin:token)',
    );
  }
  return token;
}

function sha256(text: string): Buffer {
  return createHash('sha256').update(text, 'utf8').digest();
}
