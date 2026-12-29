import {
  Controller,
  Get,
  HttpCode,
  Param,
  ParseIntPipe,
  Post,
  Put,
} from '@nestjs/common';
import type { CertifiedKey } from '@pfaas/crypto-core';
import { PlatformIdParam } from '../request-schemas';
import { SigningKeysService } from './signing-keys.service';

@Controller('platforms/:platformId/signing-keys')
export class SigningKeysController {
  constructor(private readonly keys: SigningKeysService) {}

  @Get()
  list(@PlatformIdParam() platformId: string): Promise<CertifiedKey[]> {
    return this.keys.list(platformId);
  }

  /** Перший ключ (…/1) або ротація (наступна версія) */
  @Put(':version')
  certify(
    @PlatformIdParam() platformId: string,
    @Param('version', ParseIntPipe) version: number,
  ): Promise<CertifiedKey> {
    return this.keys.certify(platformId, version);
  }

  @Post(':version/revoke')
  @HttpCode(200)
  revoke(
    @PlatformIdParam() platformId: string,
    @Param('version', ParseIntPipe) version: number,
  ): Promise<CertifiedKey> {
    return this.keys.revoke(platformId, version);
  }
}
