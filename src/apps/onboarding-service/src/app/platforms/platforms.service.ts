import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PlatformEntity, violatedConstraint } from '@pfaas/core-db';
import { Repository } from 'typeorm';
import { PlatformExistsError, PlatformNotFoundError } from '../errors';

/** Платформи – клієнти PFaaS. Нова платформа ще не має ні ключа підпису, ні API-ключа */
@Injectable()
export class PlatformsService {
  private readonly logger = new Logger(PlatformsService.name);

  constructor(
    @InjectRepository(PlatformEntity)
    private readonly platforms: Repository<PlatformEntity>,
  ) {}

  async create(platformId: string, name: string): Promise<PlatformEntity> {
    // Політику за замовчуванням і час створення дає база
    const platform = this.platforms.create({ platformId, name });
    try {
      await this.platforms.insert(platform);
    } catch (error) {
      if (violatedConstraint(error) === 'platforms_pkey') {
        throw new PlatformExistsError(platformId);
      }
      throw error;
    }
    this.logger.log(`Platform ${platformId} created`);
    return platform;
  }

  list(): Promise<PlatformEntity[]> {
    return this.platforms.find({ order: { platformId: 'ASC' } });
  }

  async assertExists(platformId: string): Promise<void> {
    if (!(await this.platforms.existsBy({ platformId }))) {
      throw new PlatformNotFoundError(platformId);
    }
  }
}
