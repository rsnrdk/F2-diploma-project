import { Body, Controller, Get, Post, Put } from '@nestjs/common';
import type { PlatformEntity } from '@pfaas/core-db';
import { z } from 'zod';
import {
  PlatformIdParam,
  platformIdSchema,
  titleSchema,
} from '../request-schemas';
import { PlatformsService } from './platforms.service';

// strictObject: зайве поле – 400. Одруківка в назві поля не мине непоміченою
const newPlatformSchema = z.strictObject({
  platformId: platformIdSchema,
  name: titleSchema(200),
});

// Крайні значення – ті самі, що в базі (platforms_*_ceiling, platforms_*_range)
const limitsSchema = z.strictObject({
  maxRollsLimit: z.int().min(1).max(1_000_000),
  maxAgeSecondsLimit: z.int().min(3600).max(2_592_000), // 30 днів
  requestsPerSecond: z.int().min(1).max(10_000),
});

@Controller('platforms')
export class PlatformsController {
  constructor(private readonly platforms: PlatformsService) {}

  @Post()
  create(
    @Body({ schema: newPlatformSchema })
    { platformId, name }: z.infer<typeof newPlatformSchema>,
  ): Promise<PlatformEntity> {
    return this.platforms.create(platformId, name);
  }

  @Get()
  list(): Promise<PlatformEntity[]> {
    return this.platforms.list();
  }

  /** Стелі політики й ліміт запитів. Саму політику платформа обирає в core-api: PUT /policy */
  @Put(':platformId/limits')
  setLimits(
    @PlatformIdParam() platformId: string,
    @Body({ schema: limitsSchema }) limits: z.infer<typeof limitsSchema>,
  ): Promise<PlatformEntity> {
    return this.platforms.setLimits(platformId, limits);
  }
}
