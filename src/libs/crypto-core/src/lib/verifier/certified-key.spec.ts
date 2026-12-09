import { ed25519 } from '@noble/curves/ed25519.js';
import { bytesToHex } from '@noble/hashes/utils.js';
import { base64 } from '@scure/base';
import { type JsonObject } from '../adapters/adapter';
import { canonicalHash } from '../hashing/hashing';
import {
  type CertifiedKey,
  certificationPayload,
  InvalidCertifiedKeyError,
  isKeyValidAt,
  parseCertifiedKey,
  verifyCertificate,
} from './certified-key';

const rootSecret = new Uint8Array(32).fill(1);
const rootPublic = ed25519.getPublicKey(rootSecret);
const platformSecret = new Uint8Array(32).fill(2);

const ISSUED_AT = '2026-09-17T10:00:00.000Z';
const VALID_UNTIL = '2027-09-17T10:00:00.000Z';
const REVOKED_AT = '2026-12-01T00:00:00.000Z';

/** Копія об'єкта без одного поля */
function without(object: JsonObject, key: string): JsonObject {
  return Object.fromEntries(
    Object.entries(object).filter(([name]) => name !== key),
  );
}

/** Сертифікат, підписаний тестовим root-ключем; overrides – після підпису. */
function issue(
  overrides: Partial<CertifiedKey> = {},
  secret = rootSecret,
): CertifiedKey {
  const fields = {
    platformId: 'platform_A',
    public_key: bytesToHex(ed25519.getPublicKey(platformSecret)),
    keyId: 'platform_A_signing_key_v1',
    issuedAt: ISSUED_AT,
    validUntil: VALID_UNTIL,
  };
  const signature = ed25519.sign(
    canonicalHash(certificationPayload(fields)),
    secret,
  );
  return {
    ...fields,
    root_signature: base64.encode(signature),
    status: 'active',
    revokedAt: null,
    ...overrides,
  };
}

describe('parseCertifiedKey', () => {
  const raw: JsonObject = { ...issue() };

  it('валідний JSON → CertifiedKey', () => {
    expect(parseCertifiedKey(raw)).toEqual(issue());
  });

  it('відкликаний сертифікат', () => {
    const revoked = { ...raw, status: 'revoked', revokedAt: REVOKED_AT };
    expect(parseCertifiedKey(revoked).revokedAt).toBe(REVOKED_AT);
  });

  it('зайві поля відкидаються', () => {
    expect(parseCertifiedKey({ ...raw, extra: 1 })).toEqual(issue());
  });

  it.each([
    'platformId',
    'public_key',
    'keyId',
    'issuedAt',
    'validUntil',
    'root_signature',
  ])('%s: відсутнє, порожнє або не рядок → помилка', (key) => {
    for (const broken of [
      without(raw, key),
      { ...raw, [key]: '' },
      { ...raw, [key]: 1 },
    ]) {
      expect(() => parseCertifiedKey(broken)).toThrow(
        new InvalidCertifiedKeyError(`${key} must be a non-empty string`),
      );
    }
  });

  it.each([{ status: 'paused' }, { status: null }])(
    'status %j → помилка',
    (override) => {
      expect(() => parseCertifiedKey({ ...raw, ...override })).toThrow(
        new InvalidCertifiedKeyError("status must be 'active' or 'revoked'"),
      );
    },
  );

  it('revokedAt відсутній, порожній або не рядок → помилка', () => {
    for (const broken of [
      without(raw, 'revokedAt'),
      { ...raw, revokedAt: '' },
      { ...raw, revokedAt: 1 },
    ]) {
      expect(() => parseCertifiedKey(broken)).toThrow(
        new InvalidCertifiedKeyError(
          'revokedAt must be null or a non-empty string',
        ),
      );
    }
  });
});

describe('certificationPayload', () => {
  it('рівно 5 полів з 02, public_key → platform_public_key', () => {
    const cert = issue({ status: 'revoked', revokedAt: REVOKED_AT });
    expect(certificationPayload(cert)).toEqual({
      platformId: 'platform_A',
      platform_public_key: cert.public_key,
      keyId: 'platform_A_signing_key_v1',
      issuedAt: ISSUED_AT,
      validUntil: VALID_UNTIL,
    });
  });
});

describe('verifyCertificate', () => {
  it('чесний сертифікат → true', () => {
    expect(verifyCertificate(issue(), rootPublic)).toBe(true);
  });

  it('status і revokedAt не підписані', () => {
    const cert = issue({ status: 'revoked', revokedAt: REVOKED_AT });
    expect(verifyCertificate(cert, rootPublic)).toBe(true);
  });

  it.each([
    ['platformId', { platformId: 'platform_B' }],
    ['public_key', { public_key: '00'.repeat(32) }],
    ['keyId', { keyId: 'platform_A_signing_key_v2' }],
    ['issuedAt', { issuedAt: '2026-09-16T10:00:00.000Z' }],
    ['validUntil', { validUntil: '2099-09-17T10:00:00.000Z' }],
  ])('змінене %s → false', (_name, overrides) => {
    expect(verifyCertificate(issue(overrides), rootPublic)).toBe(false);
  });

  it('підписано не root-ключем → false', () => {
    const cert = issue({}, new Uint8Array(32).fill(3));
    expect(verifyCertificate(cert, rootPublic)).toBe(false);
  });

  it('root_signature не base64 → false', () => {
    const cert = issue({ root_signature: 'vault:v1:abc' });
    expect(verifyCertificate(cert, rootPublic)).toBe(false);
  });
});

describe('isKeyValidAt', () => {
  const active = issue();
  const revoked = issue({ status: 'revoked', revokedAt: REVOKED_AT });

  it.each([
    ['рівно issuedAt', ISSUED_AT, true],
    ['за 1 мс до issuedAt', '2026-09-17T09:59:59.999Z', false],
    ['всередині', '2027-01-01T00:00:00.000Z', true],
    ['за 1 мс до validUntil', '2027-09-17T09:59:59.999Z', true],
    ['рівно validUntil', VALID_UNTIL, false],
  ])('active, %s → %s', (_name, at, expected) => {
    expect(isKeyValidAt(active, at)).toBe(expected);
  });

  it.each([
    ['до відкликання', '2026-11-30T23:59:59.999Z', true],
    ['рівно revokedAt', REVOKED_AT, false],
    ['після відкликання', '2027-01-01T00:00:00.000Z', false],
  ])('revoked, %s → %s', (_name, at, expected) => {
    expect(isKeyValidAt(revoked, at)).toBe(expected);
  });

  it('суперечливі дані → false', () => {
    const at = '2026-10-01T00:00:00.000Z';
    expect(isKeyValidAt(issue({ revokedAt: REVOKED_AT }), at)).toBe(false);
    expect(isKeyValidAt(issue({ status: 'revoked' }), at)).toBe(false);
    expect(
      isKeyValidAt(issue({ status: 'revoked', revokedAt: 'вчора' }), at),
    ).toBe(false);
  });

  it('невалідний формат часу → false', () => {
    const at = '2026-10-01T00:00:00.000Z';
    expect(isKeyValidAt(active, '2026-10-01T00:00:00Z')).toBe(false);
    expect(isKeyValidAt(issue({ issuedAt: 'garbage' }), at)).toBe(false);
    expect(isKeyValidAt(issue({ validUntil: 'garbage' }), at)).toBe(false);
  });
});
