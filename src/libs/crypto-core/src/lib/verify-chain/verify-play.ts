import {
  type Check,
  checkCertificate,
  checkCommitBinding,
  checkModelConfig,
  checkNonceContinuity,
  checkOutcome,
  checkPlaySignature,
  checkResultRecompute,
  checkRevealRecord,
  checkSeedCommitment,
} from './checks';
import { KeyRing } from './key-ring';
import { CheckFailure, type VerifyInput } from './verify-input';

/** Ідентифікатори перевірок у відповіді /verify (07 §6) */
export type CheckId =
  | 'certificate'
  | 'play_signature'
  | 'prize_table'
  | 'prize_mapping'
  | 'commit_binding'
  | 'reveal_signature'
  | 'seed_commitment'
  | 'result_recompute'
  | 'nonce_continuity';

/** pending – чекає на reveal; skipped – не запускалась, бо раніше вже fail */
export type CheckStatus = 'pass' | 'fail' | 'pending' | 'skipped';

export interface CheckResult {
  readonly id: CheckId;
  readonly status: CheckStatus;
  /** Лише для fail, наприклад "8.1: recomputed 4508, payload 7541" */
  readonly reason?: string;
}

export type Verdict = 'VERIFIED' | 'PENDING_REVEAL' | 'FAILED';

/** verdict і checks з відповіді /verify (07 §6); playId, prizeId і data додає API */
export interface VerifyResult {
  readonly verdict: Verdict;
  readonly checks: readonly CheckResult[];
}

/** Перевірки 1–9 у порядку 07 §4: від кореня довіри до конкретного числа */
const CHECKS: readonly (readonly [CheckId, Check])[] = [
  ['certificate', checkCertificate],
  ['play_signature', checkPlaySignature],
  ['prize_table', checkModelConfig],
  ['prize_mapping', checkOutcome],
  ['commit_binding', checkCommitBinding],
  ['reveal_signature', checkRevealRecord],
  ['seed_commitment', checkSeedCommitment],
  ['result_recompute', checkResultRecompute],
  ['nonce_continuity', checkNonceContinuity],
];

/** Перевірки 1–5 не потребують server_seed, з 6-ї – лише після reveal() */
const BEFORE_REVEAL = 5;

/** Причина: наші fail() – як є, інші помилки (адаптер, канонізація) – разом із назвою */
function reasonOf(error: unknown): string {
  return error instanceof CheckFailure ? error.message : String(error);
}

/**
 * Ланцюжок перевірок 07 для однієї операції. Ніколи не кидає:
 * нечесний результат – це коректна відповідь FAILED, а не помилка (07 §7)
 */
export function verifyPlay(input: VerifyInput): VerifyResult {
  const keys = new KeyRing(input.keys, input.rootPublicKey);
  // До reveal() server_seed секретний – перевірки 6–9 чекають
  const pending = input.seedPair['status'] === 'active';
  const checks: CheckResult[] = [];
  let failed = false;

  CHECKS.forEach(([id, check], index) => {
    // Кожна наступна перевірка має сенс, лише коли пройшли попередні
    if (failed) {
      checks.push({ id, status: 'skipped' });
    } else if (pending && index >= BEFORE_REVEAL) {
      checks.push({ id, status: 'pending' });
    } else {
      try {
        check(input, keys);
        checks.push({ id, status: 'pass' });
      } catch (error) {
        failed = true;
        checks.push({ id, status: 'fail', reason: reasonOf(error) });
      }
    }
  });

  let verdict: Verdict = 'VERIFIED';
  if (failed) {
    verdict = 'FAILED';
  } else if (pending) {
    verdict = 'PENDING_REVEAL';
  }
  return { verdict, checks };
}
