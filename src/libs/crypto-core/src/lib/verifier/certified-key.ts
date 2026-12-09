import { type JsonObject } from '../adapters/adapter';
import { decodeBase64, verifySignedObject } from './signature-verifier';
import { parseUtcMillis } from './utc-time';

/** Сертифікат ключа платформи з реєстру (02, CertifiedKey; 07, GET /keys/{keyId}). */
export interface CertifiedKey {
  readonly platformId: string;
  readonly public_key: string; // hex, 32 байти
  readonly keyId: string;
  readonly issuedAt: string;
  readonly validUntil: string;
  readonly root_signature: string; // base64, 64 байти
  readonly status: 'active' | 'revoked';
  readonly revokedAt: string | null;
}

/** Поля, які підписує root-ключ. status і revokedAt сюди не входять (02). */
export type CertificationFields = Pick<
  CertifiedKey,
  'platformId' | 'public_key' | 'keyId' | 'issuedAt' | 'validUntil'
>;

/** JSON сертифіката має неправильну форму. */
export class InvalidCertifiedKeyError extends Error {
  override readonly name = 'InvalidCertifiedKeyError';
}

function stringField(raw: JsonObject, key: string): string {
  const value = raw[key];
  if (typeof value !== 'string' || value.length === 0) {
    throw new InvalidCertifiedKeyError(`${key} must be a non-empty string`);
  }
  return value;
}

/**
 * JSON з реєстру → CertifiedKey. Перевіряє лише форму;
 * підпис перевіряє verifyCertificate, час – isKeyValidAt.
 */
export function parseCertifiedKey(raw: JsonObject): CertifiedKey {
  const status = raw['status'];
  if (status !== 'active' && status !== 'revoked') {
    throw new InvalidCertifiedKeyError("status must be 'active' or 'revoked'");
  }

  const revokedAt = raw['revokedAt'];
  if (
    revokedAt !== null &&
    (typeof revokedAt !== 'string' || revokedAt.length === 0)
  ) {
    throw new InvalidCertifiedKeyError(
      'revokedAt must be null or a non-empty string',
    );
  }

  return {
    platformId: stringField(raw, 'platformId'),
    public_key: stringField(raw, 'public_key'),
    keyId: stringField(raw, 'keyId'),
    issuedAt: stringField(raw, 'issuedAt'),
    validUntil: stringField(raw, 'validUntil'),
    root_signature: stringField(raw, 'root_signature'),
    status,
    revokedAt,
  };
}

/** Те, що підписує root-ключ (02, certification_payload). */
export function certificationPayload(cert: CertificationFields): JsonObject {
  return {
    platformId: cert.platformId,
    platform_public_key: cert.public_key, // у payload поле зветься інакше!
    keyId: cert.keyId,
    issuedAt: cert.issuedAt,
    validUntil: cert.validUntil,
  };
}

/** 07, перевірка 1.1: сертифікат справді підписано root-ключем PFaaS. */
export function verifyCertificate(
  cert: CertifiedKey,
  rootPublicKey: Uint8Array,
): boolean {
  const signature = decodeBase64(cert.root_signature);
  if (signature === null) {
    return false;
  }

  return verifySignedObject(
    rootPublicKey,
    certificationPayload(cert),
    signature,
  );
}

/**
 * 07, перевірки 1.3–1.4: чи діяв ключ у момент at – не «зараз»!
 * at – payload.timestamp операції, registeredAt таблиці,
 * createdAt commitment або revealedAt.
 */
export function isKeyValidAt(cert: CertifiedKey, at: string): boolean {
  const time = parseUtcMillis(at);
  const issuedAt = parseUtcMillis(cert.issuedAt);
  const validUntil = parseUtcMillis(cert.validUntil);
  if (time === null || issuedAt === null || validUntil === null) {
    return false;
  }

  if (time < issuedAt || time >= validUntil) {
    return false;
  }

  if (cert.status === 'active') {
    return cert.revokedAt === null; // active з revokedAt – суперечливі дані
  }

  const revokedAt =
    cert.revokedAt === null ? null : parseUtcMillis(cert.revokedAt);
  return revokedAt !== null && time < revokedAt;
}
