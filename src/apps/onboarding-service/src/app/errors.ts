import {
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';

// Відповіді з полем code: програма розрізняє помилки за ним, а не за текстом (11 §6)

export class PlatformNotFoundError extends NotFoundException {
  constructor(platformId: string) {
    super({
      statusCode: 404,
      code: 'PLATFORM_NOT_FOUND',
      message: `no platform ${platformId}`,
    });
  }
}

export class PlatformExistsError extends ConflictException {
  constructor(platformId: string) {
    super({
      statusCode: 409,
      code: 'PLATFORM_EXISTS',
      message: `platform ${platformId} already exists`,
    });
  }
}

/** У цієї платформи немає ключа підпису з такою версією */
export class SigningKeyNotFoundError extends NotFoundException {
  constructor(platformId: string, version: number) {
    super({
      statusCode: 404,
      code: 'SIGNING_KEY_NOT_FOUND',
      message: `${platformId} has no signing key version ${version}`,
    });
  }
}

/** Версії йдуть підряд: після 1 може бути лише 2 */
export class KeyVersionConflictError extends ConflictException {
  constructor(nextVersion: number) {
    super({
      statusCode: 409,
      code: 'KEY_VERSION_CONFLICT',
      message: `the next signing key version is ${nextVersion}`,
    });
  }
}

/** Такий сертифікат відхилив би кожен верифікатор. Повтор не допоможе: це налаштування */
export class RootKeyMismatchError extends InternalServerErrorException {
  constructor() {
    super({
      statusCode: 500,
      code: 'ROOT_KEY_MISMATCH',
      message:
        'root_signing_key in Vault does not match PFAAS_ROOT_PUBLIC_KEY, nothing is saved',
    });
  }
}

/** У цієї платформи немає API-ключа з таким apiKeyId */
export class ApiKeyNotFoundError extends NotFoundException {
  constructor(apiKeyId: string) {
    super({
      statusCode: 404,
      code: 'API_KEY_NOT_FOUND',
      message: `no API key ${apiKeyId}`,
    });
  }
}
