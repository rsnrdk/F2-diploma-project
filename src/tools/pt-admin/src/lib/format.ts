import type { CertifiedKey } from '@pfaas/crypto-core';

const DAY_MS = 24 * 60 * 60_000;

/** Таблиця з вирівняними колонками */
export function table(
  header: readonly string[],
  rows: readonly (readonly (string | number)[])[],
): string {
  const lines = [header, ...rows].map((row) => row.map(String));
  const widths = header.map((_, column) =>
    Math.max(...lines.map((line) => line[column]?.length ?? 0)),
  );
  return lines
    .map((line) =>
      line
        .map((cell, column) => cell.padEnd(widths[column] ?? 0))
        .join('  ')
        .trimEnd(),
    )
    .join('\n');
}

/** 2027-12-29T10:15:30.123Z → 2027-12-29 10:15 UTC */
export function time(iso: string): string {
  return `${iso.slice(0, 16).replace('T', ' ')} UTC`;
}

export function isUsable(key: CertifiedKey): boolean {
  return key.status === 'active' && Date.parse(key.validUntil) > Date.now();
}

/** Повних днів до кінця дії. Для відкликаного чи простроченого – 0 */
export function daysLeft(key: CertifiedKey): number {
  return isUsable(key)
    ? Math.floor((Date.parse(key.validUntil) - Date.now()) / DAY_MS)
    : 0;
}

export function stateOf(key: CertifiedKey): string {
  if (key.status === 'revoked') {
    return 'відкликаний';
  }
  return isUsable(key) ? 'чинний' : 'прострочений';
}
