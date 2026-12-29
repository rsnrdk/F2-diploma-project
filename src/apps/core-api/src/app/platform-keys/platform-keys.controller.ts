import { Controller, Get } from '@nestjs/common';
import type { CertifiedKey } from '@pfaas/crypto-core';
import { Public } from '../auth/public.decorator';
import { RegistryIdParam } from '../request-schemas';
import { PlatformKeysService } from './platform-keys.service';

/** Публічний реєстр: сертифікати ключів (07 §1) */
@Public()
@Controller('keys')
export class PlatformKeysController {
  constructor(private readonly keys: PlatformKeysService) {}

  @Get(':keyId')
  get(@RegistryIdParam('keyId') keyId: string): Promise<CertifiedKey> {
    return this.keys.get(keyId);
  }
}
