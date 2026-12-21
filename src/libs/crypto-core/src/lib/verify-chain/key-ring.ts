import { type JsonObject } from '../adapters/adapter';
import {
  type CertifiedKey,
  isKeyValidAt,
  parseCertifiedKey,
  verifyCertificate,
} from '../verifier/certified-key';
import {
  decodeBase64,
  decodeHex,
  verifySignedObject,
} from '../verifier/signature-verifier';
import { fail, type SignedRecord } from './verify-input';

interface TrustedKey {
  readonly cert: CertifiedKey;
  readonly publicKey: Uint8Array;
}

/**
 * Сертифікати ключів платформи (GET /keys/{keyId}).
 * Підпис root перевіряється один раз на keyId: у перевірці 9 Play можуть бути тисячі,
 * а ключ у них зазвичай один
 */
export class KeyRing {
  private readonly trusted = new Map<string, TrustedKey>();

  constructor(
    private readonly keys: readonly JsonObject[],
    private readonly rootPublicKey: Uint8Array,
  ) {}

  /**
   * Перевірка 1 для ключа keyId: публічний ключ, якщо ключ належить platformId
   * і діяв у момент at (не «зараз»!)
   */
  publicKeyAt(keyId: string, platformId: string, at: string): Uint8Array {
    const { cert, publicKey } = this.trust(keyId);
    if (cert.platformId !== platformId) {
      fail(
        `1.2: key ${keyId} belongs to ${cert.platformId}, not ${platformId}`,
      );
    }
    if (!isKeyValidAt(cert, at)) {
      fail(`1.3–1.4: key ${keyId} was not valid at ${at}`);
    }
    return publicKey;
  }

  /** Підпис запису (Play, комітмент, RevealRecord) ключем, що діяв у момент at */
  verifyRecord(
    record: SignedRecord,
    platformId: string,
    at: string,
    what: string,
  ): void {
    const publicKey = this.publicKeyAt(record.keyId, platformId, at);
    const signature = decodeBase64(record.signature);
    if (
      signature === null ||
      !verifySignedObject(publicKey, record.payload, signature)
    ) {
      fail(`${what} signature is invalid`);
    }
  }

  /** 1.1: сертифікат підписано root-ключем */
  private trust(keyId: string): TrustedKey {
    const known = this.trusted.get(keyId);
    if (known !== undefined) {
      return known;
    }

    const raw = this.keys.find((key) => key['keyId'] === keyId);
    if (raw === undefined) {
      fail(`1.1: certificate ${keyId} not found`);
    }
    const cert = parseCertifiedKey(raw);
    if (!verifyCertificate(cert, this.rootPublicKey)) {
      fail(`1.1: root signature of ${keyId} is invalid`);
    }
    const publicKey = decodeHex(cert.public_key);
    if (publicKey === null) {
      fail(`1.1: public_key of ${keyId} is not hex`);
    }

    const key = { cert, publicKey };
    this.trusted.set(keyId, key);
    return key;
  }
}
