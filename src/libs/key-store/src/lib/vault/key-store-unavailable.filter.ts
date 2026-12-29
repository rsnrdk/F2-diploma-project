import {
  type ArgumentsHost,
  Catch,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { BaseExceptionFilter } from '@nestjs/core';
import { KeyStoreUnavailableError } from '../errors';

/**
 * Vault недоступний – 503 VAULT_UNAVAILABLE: запит можна повторити (10 §9, 11 §6).
 * Діє на всі маршрути сервісу, де підключено VaultModule
 */
@Catch(KeyStoreUnavailableError)
export class KeyStoreUnavailableFilter extends BaseExceptionFilter {
  private readonly logger = new Logger(KeyStoreUnavailableFilter.name);

  override catch(error: KeyStoreUnavailableError, host: ArgumentsHost): void {
    // Причина – лише в лог: клієнтові адреса Vault і назва ключа ні до чого
    this.logger.warn(error.message);

    const answer = new ServiceUnavailableException({
      statusCode: 503,
      code: 'VAULT_UNAVAILABLE',
      message: 'Key store is temporarily unavailable',
    });
    super.catch(answer, host);
  }
}
