import { Column, Entity, PrimaryColumn } from 'typeorm';

/**
 * Версія конфігурації моделі (03, 08). Рядки лише додаються і ніколи не змінюються.
 *
 * supersededAt і status не зберігаються, а обчислюються: supersededAt – це найраніший
 * activeFrom серед новіших версій, а scheduled стає active просто з плином часу
 */
@Entity('prize_tables')
export class PrizeTableEntity {
  @PrimaryColumn({ name: 'platform_id', type: 'text' })
  platformId!: string;

  /** gameId + "_v" + version, унікальний у межах платформи */
  @PrimaryColumn({ name: 'prize_table_id', type: 'text' })
  prizeTableId!: string;

  @Column({ name: 'game_id', type: 'text' })
  gameId!: string;

  @Column({ name: 'version', type: 'integer' })
  version!: number;

  /**
   * Канонічний JSON (RFC 8785) – рівно той текст, що хешувався й підписувався.
   * Колонки поруч – лише покажчик для пошуку, база звіряє їх із цим текстом
   */
  @Column({ name: 'payload', type: 'text' })
  payload!: string;

  /** SHA-256 від payload, 64 hex-символи */
  @Column({ name: 'table_hash', type: 'text' })
  tableHash!: string;

  /** Підпис ключа платформи, base64 */
  @Column({ name: 'table_signature', type: 'text' })
  tableSignature!: string;

  @Column({ name: 'key_id', type: 'text' })
  keyId!: string;

  @Column({
    name: 'registered_at',
    type: 'timestamp with time zone',
    precision: 3,
  })
  registeredAt!: Date;

  @Column({
    name: 'active_from',
    type: 'timestamp with time zone',
    precision: 3,
  })
  activeFrom!: Date;
}
