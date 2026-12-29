import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Сертифікат ключа підпису платформи (02, CertifiedKey).
 * Поля status немає: він однозначно випливає з revokedAt (null – active)
 */
@Entity('certified_keys')
export class CertifiedKeyEntity {
  /** platform_A_signing_key_v1 */
  @PrimaryColumn({ name: 'key_id', type: 'text' })
  keyId!: string;

  @Column({ name: 'platform_id', type: 'text' })
  platformId!: string;

  /** Номер у кінці keyId. Ротація – новий рядок із наступним номером */
  @Column({ name: 'key_version', type: 'integer' })
  keyVersion!: number;

  /** Ed25519, 64 hex-символи */
  @Column({ name: 'public_key', type: 'text' })
  publicKey!: string;

  @Column({
    name: 'issued_at',
    type: 'timestamp with time zone',
    precision: 3,
  })
  issuedAt!: Date;

  @Column({
    name: 'valid_until',
    type: 'timestamp with time zone',
    precision: 3,
  })
  validUntil!: Date;

  /** Підпис root-ключа, base64 */
  @Column({ name: 'root_signature', type: 'text' })
  rootSignature!: string;

  @Column({
    name: 'revoked_at',
    type: 'timestamp with time zone',
    precision: 3,
    nullable: true,
  })
  revokedAt!: Date | null;
}
