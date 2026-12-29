import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';

/**
 * Маршрут без API-ключа: health, публічний реєстр, /verify.
 * Усе, що так не позначено, ключ вимагає
 */
export const Public = () => SetMetadata(IS_PUBLIC, true);
