import { Param } from '@nestjs/common';
import { z } from 'zod';

/** Той самий формат, що в базі (platforms_id_format): platformId стає частиною keyId */
export const platformIdSchema = z
  .string()
  .regex(/^platform_[A-Za-z0-9_-]{1,64}$/);

/** Назва для людей. Без керівних символів: нульовий PostgreSQL не зберігає */
export const titleSchema = (maxLength: number) =>
  z
    .string()
    .trim()
    .min(1)
    .max(maxLength)
    .regex(/^\P{Cc}*$/u);

/** platformId з адреси запиту */
export const PlatformIdParam = () =>
  Param('platformId', { schema: platformIdSchema });
