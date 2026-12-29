import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CertifiedKeyEntity } from '@pfaas/core-db';
import { PlatformKeysController } from './platform-keys.controller';
import { PlatformKeysService } from './platform-keys.service';

@Module({
  imports: [TypeOrmModule.forFeature([CertifiedKeyEntity])],
  controllers: [PlatformKeysController],
  providers: [PlatformKeysService],
  exports: [PlatformKeysService],
})
export class PlatformKeysModule {}
