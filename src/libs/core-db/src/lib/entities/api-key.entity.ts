import { Column, Entity, PrimaryColumn } from 'typeorm';

/** API-ключ платформи. Сам ключ показується один раз, у базі – лише його SHA-256 */
@Entity('api_keys')
export class ApiKeyEntity {
  /** Публічний ідентифікатор: за ним ключ відкликають, не знаючи самого ключа */
  @PrimaryColumn({
    name: 'api_key_id',
    type: 'uuid',
    default: () => 'uuidv7()',
  })
  apiKeyId!: string;

  @Column({ name: 'platform_id', type: 'text' })
  platformId!: string;

  /** Для людей: «production», «staging» */
  @Column({ name: 'label', type: 'text' })
  label!: string;

  /** SHA-256, 64 hex-символи */
  @Column({ name: 'key_hash', type: 'text' })
  keyHash!: string;

  @Column({
    name: 'created_at',
    type: 'timestamp with time zone',
    precision: 3,
    default: () => 'now()',
  })
  createdAt!: Date;

  /** null – ключ чинний */
  @Column({
    name: 'revoked_at',
    type: 'timestamp with time zone',
    precision: 3,
    nullable: true,
  })
  revokedAt!: Date | null;
}
