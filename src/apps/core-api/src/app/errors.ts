import { BadRequestException } from '@nestjs/common';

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
