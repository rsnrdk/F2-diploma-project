import {
  BadRequestException,
  ConflictException,
  InternalServerErrorException,
  NotFoundException,
} from '@nestjs/common';

// Відповіді з полем code: програма розрізняє помилки за ним, а не за текстом (11 §6)

/** Значення правильне, але цій платформі PFaaS стільки не дозволив (04, крок 5) */
export class PolicyLimitExceededError extends BadRequestException {
  constructor(field: string) {
    super({
      statusCode: 400,
      code: 'POLICY_LIMIT_EXCEEDED',
      message: `${field} is above the limit set by PFaaS, see GET /policy`,
    });
  }
}

/** Конфігурація не пройшла валідацію адаптера (03, крок 2; 08 §2) */
export class ConfigRejectedError extends BadRequestException {
  constructor(reason: string) {
    super({ statusCode: 400, code: 'INVALID_CONFIG', message: reason });
  }
}

/** Зміна правил має бути видна заздалегідь (03, крок 7) */
export class ActiveFromTooEarlyError extends BadRequestException {
  constructor(earliest: Date) {
    super({
      statusCode: 400,
      code: 'ACTIVE_FROM_TOO_EARLY',
      message: `activeFrom must be ${earliest.toISOString()} or later, omit it for the earliest possible`,
    });
  }
}

/** Інший запит щойно зареєстрував версію з тим самим номером, але з іншим змістом */
export class RegistrationConflictError extends ConflictException {
  constructor(gameId: string) {
    super({
      statusCode: 409,
      code: 'REGISTRATION_CONFLICT',
      message: `another version of ${gameId} was registered at the same moment, check it and repeat`,
    });
  }
}

export class PrizeTableNotFoundError extends NotFoundException {
  constructor(platformId: string, prizeTableId: string) {
    super({
      statusCode: 404,
      code: 'PRIZE_TABLE_NOT_FOUND',
      message: `${platformId} has no ${prizeTableId}`,
    });
  }
}

export class CertifiedKeyNotFoundError extends NotFoundException {
  constructor(keyId: string) {
    super({
      statusCode: 404,
      code: 'KEY_NOT_FOUND',
      message: `no certified key ${keyId}`,
    });
  }
}

/** Ключа ще не сертифіковано, або він прострочений чи відкликаний. Новий видає PFaaS (02) */
export class NoActiveSigningKeyError extends ConflictException {
  constructor(platformId: string) {
    super({
      statusCode: 409,
      code: 'NO_ACTIVE_SIGNING_KEY',
      message: `${platformId} has no valid signing key, contact PFaaS`,
    });
  }
}

/** Повтор не допоможе: ключ у Vault не той, що в сертифікаті */
export class SigningKeyMismatchError extends InternalServerErrorException {
  constructor(keyId: string) {
    super({
      statusCode: 500,
      code: 'SIGNING_KEY_MISMATCH',
      message: `${keyId} in Vault does not match its certificate, nothing is saved`,
    });
  }
}
