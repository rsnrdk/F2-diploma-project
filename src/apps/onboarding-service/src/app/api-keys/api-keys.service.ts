import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { ApiKeyEntity, generateApiKey, hashApiKey } from '@pfaas/core-db';
import { IsNull, QueryFailedError, Repository } from 'typeorm';
import { ApiKeyNotFoundError, PlatformNotFoundError } from './api-keys.errors';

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
  constructor(
    @InjectRepository(ApiKeyEntity)
    private readonly apiKeys: Repository<ApiKeyEntity>,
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
      if (constraintOf(error) === 'api_keys_platform_fk') {
        throw new PlatformNotFoundError(`no platform ${platformId}`);
      }
      throw error;
    }
    return { ...toInfo(entity), apiKey };
  }

  /** Усі ключі платформи, разом із відкликаними, від найстаршого */
  async list(platformId: string): Promise<ApiKeyInfo[]> {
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
      throw new ApiKeyNotFoundError(`no API key ${apiKeyId}`);
    }
    return toInfo(found);
  }
}

function toInfo(entity: ApiKeyEntity): ApiKeyInfo {
  const { apiKeyId, platformId, label, createdAt, revokedAt } = entity;
  return { apiKeyId, platformId, label, createdAt, revokedAt };
}

/** Назва обмеження бази, яке порушив запит */
function constraintOf(error: unknown): string | undefined {
  return error instanceof QueryFailedError
    ? (error.driverError as { constraint?: string }).constraint
    : undefined;
}
