import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { PlatformEntity, violatedConstraint } from '@pfaas/core-db';
import { Repository } from 'typeorm';
import { PolicyLimitExceededError } from '../errors';

/** Скільки операцій і скільки часу може діяти одна seed-пара */
export type PolicyValues = Pick<PlatformEntity, 'maxRolls' | 'maxAgeSeconds'>;

/** Політика разом зі стелями й лімітом запитів, які задає PFaaS */
export type Policy = PolicyValues &
  Pick<
    PlatformEntity,
    'maxRollsLimit' | 'maxAgeSecondsLimit' | 'requestsPerSecond'
  >;

/** Яке поле перевищило стелю, якщо база відмовила через це обмеження */
const FIELD_BY_CONSTRAINT = new Map([
  ['platforms_max_rolls_range', 'maxRolls'],
  ['platforms_max_age_range', 'maxAgeSeconds'],
]);

/**
 * Політика платформи (04, крок 5). generate() копіює її в кожну нову seed-пару, тому
 * зміна діє лише на майбутні пари
 */
@Injectable()
export class PolicyService {
  private readonly logger = new Logger(PolicyService.name);

  constructor(
    @InjectRepository(PlatformEntity)
    private readonly platforms: Repository<PlatformEntity>,
  ) {}

  get(platformId: string): Promise<Policy> {
    return this.platforms.findOneOrFail({
      where: { platformId },
      select: {
        maxRolls: true,
        maxAgeSeconds: true,
        maxRollsLimit: true,
        maxAgeSecondsLimit: true,
        requestsPerSecond: true,
      },
    });
  }

  async set(
    platformId: string,
    { maxRolls, maxAgeSeconds }: PolicyValues,
  ): Promise<Policy> {
    try {
      await this.platforms.update({ platformId }, { maxRolls, maxAgeSeconds });
    } catch (error) {
      // Зі стелею порівнює сама база в мить запису: прочитана заздалегідь могла вже змінитися
      const field = FIELD_BY_CONSTRAINT.get(violatedConstraint(error) ?? '');
      if (field !== undefined) {
        throw new PolicyLimitExceededError(field);
      }
      throw error;
    }
    this.logger.log(
      `${platformId} policy: maxRolls ${maxRolls}, maxAgeSeconds ${maxAgeSeconds}`,
    );
    return this.get(platformId);
  }
}
