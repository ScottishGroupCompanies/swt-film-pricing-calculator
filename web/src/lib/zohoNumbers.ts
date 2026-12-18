/**
 * Numbers written to Zoho. Currency fields such as Deal.Amount reject a
 * value whose text is longer than 16 characters, and a raw float like
 * 1234.5678901234567 is longer than that.
 */

/** Two decimal places. NaN and Infinity stay non-finite so callers can drop them. */
export function roundCurrency(value: number): number {
  if (!Number.isFinite(value)) return value;
  const rounded = Math.round(value * 100) / 100;
  return Number(rounded.toFixed(2));
}

/**
 * Quantities and square feet. Whole counts stay whole. A long float is
 * cut to thousandths, which is enough for square feet and stays short.
 */
export function roundQuantity(value: number): number {
  if (!Number.isFinite(value)) return value;
  const rounded = Math.round(value * 1000) / 1000;
  return Number(rounded.toFixed(3));
}
