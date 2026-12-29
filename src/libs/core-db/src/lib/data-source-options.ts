import { type DataSourceOptions } from 'typeorm';
import { ApiKeyEntity } from './entities/api-key.entity';
import { CertifiedKeyEntity } from './entities/certified-key.entity';
import { PlatformEntity } from './entities/platform.entity';
import { PrizeTableEntity } from './entities/prize-table.entity';

export interface CoreDbConnection {
  readonly host: string;
  readonly port: number;
  readonly database: string;
  readonly username: string;
  readonly password: string;
  /** Видно в pg_stat_activity: який саме сервіс тримає з'єднання */
  readonly applicationName: string;
}

/** Налаштування TypeORM для бази core – однакові для сервісів, міграцій і тестів */
export function coreDataSourceOptions(
  connection: CoreDbConnection,
): DataSourceOptions {
  return {
    type: 'postgres',
    ...connection,
    entities: [
      PlatformEntity,
      ApiKeyEntity,
      CertifiedKeyEntity,
      PrizeTableEntity,
    ],
    // Схему змінюють лише міграції. synchronize підганяє таблиці під код сам
    // і може видалити колонку разом із даними
    synchronize: false,
    // TypeORM пише в лог запити разом із параметрами, а там бувають хеші ключів і seed'и
    logging: false,
    connectTimeoutMS: 5000,
  };
}
