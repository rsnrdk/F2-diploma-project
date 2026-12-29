import { Body, Controller, Get, HttpCode, Post } from '@nestjs/common';
import type { JsonObject } from '@pfaas/crypto-core';
import { z } from 'zod';
import { PlatformId } from '../auth/platform-id.decorator';
import { Public } from '../auth/public.decorator';
import { RegistryIdParam } from '../request-schemas';
import { PrizeTablesService } from './prize-tables.service';

// Поля конфігурації в кожного адаптера свої, тож їх перевіряє crypto-core, разом із зайвими.
// Час – рівно у форматі підписаних даних: UTC з мілісекундами (02, правило 4)
const registrationSchema = z.looseObject({
  activeFrom: z.iso.datetime({ precision: 3 }).optional(),
});

@Controller()
export class PrizeTablesController {
  constructor(private readonly tables: PrizeTablesService) {}

  /** 200, а не 201: повтор повертає вже зареєстровану версію, і відповідь завжди однакова */
  @Post('prize-tables')
  @HttpCode(200)
  register(
    @PlatformId() platformId: string,
    @Body({ schema: registrationSchema })
    { activeFrom, ...config }: z.infer<typeof registrationSchema>,
  ): Promise<JsonObject> {
    return this.tables.register(
      platformId,
      config as JsonObject,
      activeFrom === undefined ? undefined : new Date(activeFrom),
    );
  }

  /** Публічний реєстр (07 §1). platformId в адресі, бо gameId у двох платформ може збігтися */
  @Public()
  @Get('platforms/:platformId/prize-tables/:prizeTableId')
  get(
    @RegistryIdParam('platformId') platformId: string,
    @RegistryIdParam('prizeTableId') prizeTableId: string,
  ): Promise<JsonObject> {
    return this.tables.get(platformId, prizeTableId);
  }
}
