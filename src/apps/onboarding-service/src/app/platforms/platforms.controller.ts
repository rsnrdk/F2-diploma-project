import { Body, Controller, Get, Post } from '@nestjs/common';
import type { PlatformEntity } from '@pfaas/core-db';
import { z } from 'zod';
import { platformIdSchema, titleSchema } from '../request-schemas';
import { PlatformsService } from './platforms.service';

// strictObject: зайве поле – 400. Одруківка в назві поля не мине непоміченою
const newPlatformSchema = z.strictObject({
  platformId: platformIdSchema,
  name: titleSchema(200),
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
}
