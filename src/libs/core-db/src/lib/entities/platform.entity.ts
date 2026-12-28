import { Column, Entity, PrimaryColumn } from 'typeorm';

/** Платформа – клієнт PFaaS (02, 04). Межі й перевірки значень – у міграції */
@Entity('platforms')
export class PlatformEntity {
  @PrimaryColumn({ name: 'platform_id', type: 'text' })
  platformId!: string;

  @Column({ name: 'name', type: 'text' })
  name!: string;

  /** Політика, яку обирає платформа: копіюється в кожну нову seed-пару (04, крок 5) */
  @Column({ name: 'max_rolls', type: 'integer', default: 1000 })
  maxRolls!: number;

  @Column({ name: 'max_age_seconds', type: 'integer', default: 86_400 })
  maxAgeSeconds!: number;

  /** Верхні межі політики. Їх змінює лише адміністратор PFaaS (04, крок 5) */
  @Column({ name: 'max_rolls_limit', type: 'integer', default: 10_000 })
  maxRollsLimit!: number;

  @Column({
    name: 'max_age_seconds_limit',
    type: 'integer',
    default: 604_800,
  })
  maxAgeSecondsLimit!: number;

  /** Скільки запитів за секунду приймає core-api: разом для всіх її API-ключів (11 §8) */
  @Column({ name: 'requests_per_second', type: 'integer', default: 100 })
  requestsPerSecond!: number;

  @Column({
    name: 'created_at',
    type: 'timestamp with time zone',
    precision: 3,
    default: () => 'now()',
  })
  createdAt!: Date;
}
