import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { PrizeTableEntity } from '@pfaas/core-db';
import { PlatformKeysModule } from '../platform-keys/platform-keys.module';
import { PrizeTablesController } from './prize-tables.controller';
import { PrizeTablesService } from './prize-tables.service';

@Module({
  imports: [TypeOrmModule.forFeature([PrizeTableEntity]), PlatformKeysModule],
  controllers: [PrizeTablesController],
  providers: [PrizeTablesService],
})
export class PrizeTablesModule {}
