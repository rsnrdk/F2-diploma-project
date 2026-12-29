import { Injectable } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CertifiedKeyEntity, toCertifiedKey } from '@pfaas/core-db';
import {
  type CertifiedKey,
  decodeBase64,
  decodeHex,
  verifyHash,
} from '@pfaas/crypto-core';
import { SigningPort } from '@pfaas/key-store';
import { IsNull, LessThanOrEqual, MoreThan, Repository } from 'typeorm';
import {
  CertifiedKeyNotFoundError,
  NoActiveSigningKeyError,
  SigningKeyMismatchError,
} from '../errors';

export interface PlatformSignature {
  readonly keyId: string;
  /** base64, 64 байти */
  readonly signature: string;
}

/** Ключі підпису платформ: публічні сертифікати й самі підписи (02) */
@Injectable()
export class PlatformKeysService {
  constructor(
    @InjectRepository(CertifiedKeyEntity)
    private readonly keys: Repository<CertifiedKeyEntity>,
    private readonly signing: SigningPort,
  ) {}

  /** Відкликані й прострочені теж: ними перевіряють історичні операції */
  async get(keyId: string): Promise<CertifiedKey> {
    const key = await this.keys.findOneBy({ keyId });
    if (key === null) {
      throw new CertifiedKeyNotFoundError(keyId);
    }
    return toCertifiedKey(key);
  }

  /**
   * Підписує хеш найновішим ключем платформи, чинним на момент at (02, «Ротація ключа»).
   *
   * at – час, який стоїть у самих підписаних даних: саме на нього верифікатор перевіряє
   * чинність ключа (07, перевірка 1)
   */
  async sign(
    platformId: string,
    hash: Uint8Array,
    at: Date,
  ): Promise<PlatformSignature> {
    const key = await this.keys.findOne({
      where: {
        platformId,
        issuedAt: LessThanOrEqual(at),
        validUntil: MoreThan(at),
        revokedAt: IsNull(),
      },
      order: { keyVersion: 'DESC' },
    });
    if (key === null) {
      throw new NoActiveSigningKeyError(platformId);
    }

    const signature = await this.signing.sign(key.keyId, hash);
    // Ключ у Vault може бути не той, що в сертифікаті, – наприклад, Vault відновили зі старої
    // копії. Такий підпис відхилив би кожен верифікатор
    if (!isValidSignature(key.publicKey, hash, signature)) {
      throw new SigningKeyMismatchError(key.keyId);
    }
    return { keyId: key.keyId, signature };
  }
}

function isValidSignature(
  publicKeyHex: string,
  hash: Uint8Array,
  signatureBase64: string,
): boolean {
  const publicKey = decodeHex(publicKeyHex);
  const signature = decodeBase64(signatureBase64);
  return (
    publicKey !== null &&
    signature !== null &&
    verifyHash(publicKey, hash, signature)
  );
}
