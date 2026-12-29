import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { CertifiedKeyEntity } from '@pfaas/core-db';
import { PlatformsModule } from '../platforms/platforms.module';
import { CertificateMetrics } from './certificate-metrics';
import { SigningKeysController } from './signing-keys.controller';
import { SigningKeysService } from './signing-keys.service';

@Module({
  imports: [TypeOrmModule.forFeature([CertifiedKeyEntity]), PlatformsModule],
  controllers: [SigningKeysController],
  providers: [SigningKeysService, CertificateMetrics],
})
export class SigningKeysModule {}
