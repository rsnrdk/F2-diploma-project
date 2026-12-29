import { SetMetadata } from '@nestjs/common';

export const IS_PUBLIC = 'isPublic';

/** Маршрут без токена адміністратора. Лише для health: усе інше токен вимагає */
export const Public = () => SetMetadata(IS_PUBLIC, true);
