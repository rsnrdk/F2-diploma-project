import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import {
  ApiKeyEntity,
  generateApiKey,
  hashApiKey,
  violatedConstraint,
} from '@pfaas/core-db';
import { IsNull, Repository } from 'typeorm';
import { ApiKeyNotFoundError, PlatformNotFoundError } from '../errors';
import { PlatformsService } from '../platforms/platforms.service';

/** Усе, що можна показувати про ключ: без самого ключа і без його хешу */
export type ApiKeyInfo = Omit<ApiKeyEntity, 'keyHash'>;

export interface IssuedApiKey extends ApiKeyInfo {
  /** Сам ключ. Повертається лише тут, більше його ніхто не побачить */
  readonly apiKey: string;
}

/**
 * API-ключі платформ: видача, список, відкликання.
 *
 * Окремої операції «замінити» немає навмисно. Заміна – це видати новий ключ, перевести на
 * нього платформу і лише тоді відкликати старий: поки чинні обидва, жоден запит не впаде
 */
@Injectable()
export class ApiKeysService {
  private readonly logger = new Logger(ApiKeysService.name);

  constructor(
    @InjectRepository(ApiKeyEntity)
    private readonly apiKeys: Repository<ApiKeyEntity>,
    private readonly platforms: PlatformsService,
  ) {}

  async issue(platformId: string, label: string): Promise<IssuedApiKey> {
    const apiKey = generateApiKey();
    const keyHash = hashApiKey(apiKey) as string; // щойно створений ключ має правильний формат

    // Ідентифікатор і час створення дає база
    const entity = this.apiKeys.create({
      platformId,
      label,
      keyHash,
      revokedAt: null,
    });
    try {
      await this.apiKeys.insert(entity);
    } catch (error) {
      if (violatedConstraint(error) === 'api_keys_platform_fk') {
        throw new PlatformNotFoundError(platformId);
      }
      throw error;
    }
    this.logger.log(`API key ${entity.apiKeyId} issued for ${platformId}`);
    return { ...toInfo(entity), apiKey };
  }

  /** Усі ключі платформи, разом із відкликаними, від найстаршого */
  async list(platformId: string): Promise<ApiKeyInfo[]> {
    await this.platforms.assertExists(platformId);
    const found = await this.apiKeys.find({
      where: { platformId },
      order: { createdAt: 'ASC', apiKeyId: 'ASC' },
    });
    return found.map(toInfo);
  }

  /** Повторне відкликання нічого не змінює: лишається час першого */
  async revoke(platformId: string, apiKeyId: string): Promise<ApiKeyInfo> {
    await this.apiKeys.update(
      { platformId, apiKeyId, revokedAt: IsNull() },
      { revokedAt: () => 'now()' }, // час бази, як і в created_at
    );

    const found = await this.apiKeys.findOneBy({ platformId, apiKeyId });
    if (found === null) {
      throw new ApiKeyNotFoundError(apiKeyId);
    }
    this.logger.log(`API key ${apiKeyId} of ${platformId} revoked`);
    return toInfo(found);
  }
}

function toInfo(entity: ApiKeyEntity): ApiKeyInfo {
  const { apiKeyId, platformId, label, createdAt, revokedAt } = entity;
  return { apiKeyId, platformId, label, createdAt, revokedAt };
}
