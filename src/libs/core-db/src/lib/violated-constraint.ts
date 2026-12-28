import { QueryFailedError } from 'typeorm';

/** Назва обмеження бази, яке порушив запит. undefined – помилка іншого роду */
export function violatedConstraint(error: unknown): string | undefined {
  return error instanceof QueryFailedError
    ? (error.driverError as { constraint?: string }).constraint
    : undefined;
}
