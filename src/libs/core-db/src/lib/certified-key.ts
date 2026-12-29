import { type CertifiedKey } from '@pfaas/crypto-core';
import { type CertifiedKeyEntity } from './entities/certified-key.entity';

/**
 * Рядок бази → сертифікат у тому вигляді, який бачить верифікатор (02, CertifiedKey).
 *
 * З цього ж об'єкта береться те, що підписує root-ключ. Тому підписане й опубліковане не
 * можуть розійтися, наприклад, у форматі часу
 */
export function toCertifiedKey(entity: CertifiedKeyEntity): CertifiedKey {
  return {
    platformId: entity.platformId,
    public_key: entity.publicKey,
    keyId: entity.keyId,
    issuedAt: entity.issuedAt.toISOString(),
    validUntil: entity.validUntil.toISOString(),
    root_signature: entity.rootSignature,
    status: entity.revokedAt === null ? 'active' : 'revoked',
    revokedAt: entity.revokedAt?.toISOString() ?? null,
  };
}
