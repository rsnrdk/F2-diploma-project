import { Param } from '@nestjs/common';
import { z } from 'zod';

// Найдовший ідентифікатор – keyId: "platform_" + 64 символи + "_signing_key_v" + номер
const registryId = z.string().regex(/^[A-Za-z0-9_-]{1,100}$/);

/**
 * Ідентифікатор з адреси публічного маршруту: platformId, prizeTableId, keyId.
 * Решта символів – 400 ще до бази: наприклад, на %00 вона відповіла б помилкою
 */
export const RegistryIdParam = (name: string) =>
  Param(name, { schema: registryId });
