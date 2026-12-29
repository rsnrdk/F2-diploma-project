import { CreateCoreSchema1797940800000 } from './1797940800000-create-core-schema';
import { AddPlatformLimits1798459200000 } from './1798459200000-add-platform-limits';
import { NewestPrizeTableWins1798545600000 } from './1798545600000-newest-prize-table-wins';

/**
 * Усі міграції бази core за порядком. Список явний, а не шаблон шляху ("*.ts"):
 * після збірки webpack окремих файлів уже немає.
 *
 * Міграцію, яка потрапила в main, не редагують: базу, де вона виконана, правка не змінить.
 * Потрібна зміна – нова міграція
 */
export const CORE_MIGRATIONS = [
  CreateCoreSchema1797940800000,
  AddPlatformLimits1798459200000,
  NewestPrizeTableWins1798545600000,
];
