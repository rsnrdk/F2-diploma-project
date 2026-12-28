import { Injectable, Logger } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { CertifiedKeyEntity, toCertifiedKey } from '@pfaas/core-db';
import {
  canonicalHash,
  certificationPayload,
  type CertifiedKey,
  rootPublicKey,
  verifyCertificate,
} from '@pfaas/crypto-core';
import {
  KeyProvisioningPort,
  platformSigningKeyId,
  ROOT_SIGNING_KEY_ID,
  SigningPort,
} from '@pfaas/key-store';
import { IsNull, Repository } from 'typeorm';
import {
  KeyVersionConflictError,
  RootKeyMismatchError,
  SigningKeyNotFoundError,
} from '../errors';
import { PlatformsService } from '../platforms/platforms.service';

const VALIDITY_MS = 365 * 24 * 60 * 60_000;

/** Ключі підпису платформ: створення й сертифікація, ротація, відкликання (02) */
@Injectable()
export class SigningKeysService {
  private readonly logger = new Logger(SigningKeysService.name);
  private readonly rootPublicKey = rootPublicKey(); // не задано – сервіс не стартує

  constructor(
    @InjectRepository(CertifiedKeyEntity)
    private readonly keys: Repository<CertifiedKeyEntity>,
    private readonly platforms: PlatformsService,
    private readonly provisioning: KeyProvisioningPort,
    private readonly signing: SigningPort,
  ) {}

  /** Усі сертифікати платформи, від першої версії. Відкликані й прострочені теж */
  async list(platformId: string): Promise<CertifiedKey[]> {
    await this.platforms.assertExists(platformId);
    const found = await this.keys.find({
      where: { platformId },
      order: { keyVersion: 'ASC' },
    });
    return found.map(toCertifiedKey);
  }

  /**
   * «Нехай існує ключ версії N»: перша версія – онбординг, наступна – ротація. Попередній
   * ключ лишається чинним до свого validUntil, тому ротація нічого не зупиняє.
   *
   * Повтор повертає той самий сертифікат. Якби версію обирав сервіс, повтор після
   * загубленої відповіді створив би зайвий ключ
   */
  async certify(platformId: string, version: number): Promise<CertifiedKey> {
    // Рядків ніхто не видаляє, тож версії йдуть підряд від 1
    const nextVersion = (await this.list(platformId)).length + 1;
    if (version < 1 || version > nextVersion) {
      throw new KeyVersionConflictError(nextVersion);
    }

    if (version === nextVersion) {
      const certificate = await this.createCertificate(platformId, version);
      // Паралельний запит міг устигнути раніше: чинний сертифікат – той, що вже в базі
      await this.keys
        .createQueryBuilder()
        .insert()
        .values(certificate)
        .orIgnore()
        .execute();
      this.logger.log(`Signing key ${certificate.keyId} certified`);
    }
    return this.get(platformId, version);
  }

  /**
   * Недійсними стають лише підписи після revokedAt. Повторне відкликання нічого не змінює:
   * лишається час першого. Vault не потрібен – в аварії він може бути недоступний
   */
  async revoke(platformId: string, version: number): Promise<CertifiedKey> {
    const { keyId } = await this.get(platformId, version);
    await this.keys.update(
      { keyId, revokedAt: IsNull() },
      { revokedAt: () => 'now()' }, // годинник бази, як і в issuedAt
    );
    this.logger.warn(`Signing key ${keyId} revoked`);
    return this.get(platformId, version);
  }

  private async get(
    platformId: string,
    version: number,
  ): Promise<CertifiedKey> {
    const certificate = (await this.list(platformId))[version - 1];
    if (certificate === undefined) {
      throw new SigningKeyNotFoundError(platformId, version);
    }
    return certificate;
  }

  /**
   * Запис у базу – останній крок, після цього методу. Збій посередині лишить у Vault ключ
   * без сертифіката: він нічого не дає, а повторний запит візьме саме його
   */
  private async createCertificate(
    platformId: string,
    version: number,
  ): Promise<CertifiedKeyEntity> {
    const keyId = platformSigningKeyId(platformId, version);
    const publicKey = await this.provisioning.createSigningKey(keyId);
    const issuedAt = await this.databaseTime();
    const unsigned: CertifiedKeyEntity = {
      keyId,
      platformId,
      keyVersion: version,
      publicKey,
      issuedAt,
      validUntil: new Date(issuedAt.getTime() + VALIDITY_MS),
      rootSignature: '',
      revokedAt: null,
    };

    const payload = certificationPayload(toCertifiedKey(unsigned));
    const certificate: CertifiedKeyEntity = {
      ...unsigned,
      rootSignature: await this.signing.sign(
        ROOT_SIGNING_KEY_ID,
        canonicalHash(payload),
      ),
    };

    // Тим самим кодом і тим самим root-ключем, що й у верифікаторів
    if (!verifyCertificate(toCertifiedKey(certificate), this.rootPublicKey)) {
      throw new RootKeyMismatchError();
    }
    return certificate;
  }

  /**
   * issuedAt і revokedAt – з одного годинника. З двома, що розходяться, ключ міг би
   * виявитися відкликаним раніше, ніж виданим
   */
  private async databaseTime(): Promise<Date> {
    const [row] = await this.keys.query<{ now: Date }[]>(
      'SELECT clock_timestamp()::timestamptz(3) AS now',
    );
    return (row as { now: Date }).now;
  }
}
