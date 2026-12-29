import {
  Body,
  Controller,
  Get,
  Header,
  HttpCode,
  Param,
  ParseUUIDPipe,
  Post,
} from '@nestjs/common';
import { z } from 'zod';
import { PlatformIdParam, titleSchema } from '../request-schemas';
import {
  type ApiKeyInfo,
  ApiKeysService,
  type IssuedApiKey,
} from './api-keys.service';

const newApiKeySchema = z.strictObject({ label: titleSchema(100) });

@Controller('platforms/:platformId/api-keys')
export class ApiKeysController {
  constructor(private readonly apiKeys: ApiKeysService) {}

  /** Єдина відповідь, у якій є сам ключ */
  @Post()
  @Header('Cache-Control', 'no-store')
  issue(
    @PlatformIdParam() platformId: string,
    @Body({ schema: newApiKeySchema })
    { label }: z.infer<typeof newApiKeySchema>,
  ): Promise<IssuedApiKey> {
    return this.apiKeys.issue(platformId, label);
  }

  @Get()
  list(@PlatformIdParam() platformId: string): Promise<ApiKeyInfo[]> {
    return this.apiKeys.list(platformId);
  }

  @Post(':apiKeyId/revoke')
  @HttpCode(200)
  revoke(
    @PlatformIdParam() platformId: string,
    @Param('apiKeyId', ParseUUIDPipe) apiKeyId: string,
  ): Promise<ApiKeyInfo> {
    return this.apiKeys.revoke(platformId, apiKeyId);
  }
}
