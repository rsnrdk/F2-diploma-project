import { setTimeout as sleep } from 'node:timers/promises';
import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CertifiedKeyEntity } from '@pfaas/core-db';
import { Gauge, Registry } from '@prometheus-io/client';
import { Repository } from 'typeorm';

/** Prometheus чекає на відповідь 10 с. Зависла база не має забрати з собою решту метрик */
const QUERY_TIMEOUT_MS = 2_000;

/**
 * До якого часу платформа може підписувати: кінець дії її найновішого невідкликаного
 * сертифіката (11 §9). Без ротації вона тоді зупиниться (02).
 *
 * Саме час, а не «лишилося днів»: він правильний, навіть якщо давно не оновлювався. Дні рахує
 * Prometheus: (signing_certificate_valid_until_timestamp_seconds - time()) / 86400
 */
@Injectable()
export class CertificateMetrics {
  private readonly logger = new Logger(CertificateMetrics.name);
  private readonly gauge: Gauge<'platform_id'>;

  constructor(
    registry: Registry,
    @InjectRepository(CertifiedKeyEntity)
    private readonly keys: Repository<CertifiedKeyEntity>,
  ) {
    this.gauge = new Gauge({
      name: 'signing_certificate_valid_until_timestamp_seconds',
      help: 'Unix time until which the platform can sign; 0 if all its keys are revoked',
      labelNames: ['platform_id'],
      registers: [registry],
      collect: () => this.update(),
    });
  }

  /** Викликається щоразу, коли приходить Prometheus. База недоступна – лишаються старі значення */
  private async update(): Promise<void> {
    try {
      const platforms = await Promise.race([this.validUntil(), timeout()]);
      for (const { platformId, validUntil } of platforms) {
        this.gauge.set(
          { platform_id: platformId },
          (validUntil?.getTime() ?? 0) / 1000,
        );
      }
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Certificate metrics are not updated: ${reason}`);
    }
  }

  /**
   * null – відкликано всі ключі, платформа вже стоїть. Платформи без жодного ключа тут немає:
   * її ще не підключено, тривожитися рано
   */
  private validUntil(): Promise<
    { platformId: string; validUntil: Date | null }[]
  > {
    return this.keys
      .createQueryBuilder('key')
      .select('key.platformId', 'platformId')
      .addSelect(
        'MAX(key.validUntil) FILTER (WHERE key.revokedAt IS NULL)',
        'validUntil',
      )
      .groupBy('key.platformId')
      .getRawMany();
  }
}

async function timeout(): Promise<never> {
  await sleep(QUERY_TIMEOUT_MS, undefined, { ref: false });
  throw new Error('the database did not answer in time');
}
