/**
 * Час у форматі 02 (правило 4): UTC, ISO-8601 з мілісекундами –
 * рівно так, як пише Date.toISOString(): "2026-10-13T10:15:00.123Z".
 * Повертає мілісекунди від 1970 року або null, якщо формат інший.
 *
 * Порівнювати час рядками не можна: "…10:00:00Z" > "…10:00:00.123Z",
 * бо символ 'Z' (90) більший за '.' (46).
 */
export function parseUtcMillis(text: string): number | null {
  const millis = Date.parse(text);
  if (Number.isNaN(millis)) {
    return null;
  }

  // Date.parse поблажливий: "2026-02-30" стає 2 березня, приймає пробіл
  // замість T і "+00:00" замість Z. Зворотне перетворення відсікає все,
  // що записано не в канонічному вигляді.
  return new Date(millis).toISOString() === text ? millis : null;
}
