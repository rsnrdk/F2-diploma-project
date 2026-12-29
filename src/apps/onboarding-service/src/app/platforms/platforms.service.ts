import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PlatformEntity, violatedConstraint } from '@pfaas/core-db';
import { Repository } from 'typeorm';
import { PlatformExistsError, PlatformNotFoundError } from '../errors';

/** Межі, які задає лише PFaaS (04, крок 5; 11 §8) */
export type PlatformLimits = Pick<
  PlatformEntity,
  'maxRollsLimit' | 'maxAgeSecondsLimit' | 'requestsPerSecond'
>;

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

  /**
   * Політика, вища за нову стелю, опускається разом із нею: інакше обмежити платформу не
   * вийшло б без її згоди.
   *
   * LEAST рахує база над поточним рядком. «Прочитати, порахувати, записати» загубило б
   * зміну, яку платформа зробила між читанням і записом
   */
  async setLimits(
    platformId: string,
    limits: PlatformLimits,
  ): Promise<PlatformEntity> {
    const { affected } = await this.platforms
      .createQueryBuilder()
      .update()
      .set({
        ...limits,
        maxRolls: () => 'LEAST(max_rolls, :maxRollsLimit)',
        maxAgeSeconds: () => 'LEAST(max_age_seconds, :maxAgeSecondsLimit)',
      })
      .where({ platformId })
      .setParameters(limits)
      .execute();
    if (affected === 0) {
      throw new PlatformNotFoundError(platformId);
    }
    this.logger.log(`Platform ${platformId} limits: ${JSON.stringify(limits)}`);
    return this.platforms.findOneByOrFail({ platformId });
  }

  async assertExists(platformId: string): Promise<void> {
    if (!(await this.platforms.existsBy({ platformId }))) {
      throw new PlatformNotFoundError(platformId);
    }
  }
}
