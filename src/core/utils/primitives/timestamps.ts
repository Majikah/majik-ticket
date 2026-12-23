/** Precision policy accepted when parsing or formatting canonical UTC timestamps. */
export type CanonicalUtcTimestampPrecision = "optional-milliseconds" | "exact-milliseconds";
/** Reason classification returned when canonical UTC timestamp validation fails. */
export type CanonicalUtcTimestampStatus = "valid" | "format" | "calendar";

/**
 * Classify canonical UTC timestamps without throwing or choosing the caller's
 * error contract. General timestamps accept seconds or exact millisecond
 * precision; MJKTIX V1 event timestamps require exactly three millisecond digits.
 */
export function canonicalUtcTimestampStatus(
  value: unknown,
  precision: CanonicalUtcTimestampPrecision,
): CanonicalUtcTimestampStatus {
  const pattern = precision === "exact-milliseconds"
    ? /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
    : /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/;
  if (typeof value !== "string" || !pattern.test(value)) return "format";
  const normalized = precision === "optional-milliseconds" && !value.includes(".")
    ? value.slice(0, -1) + ".000Z"
    : value;
  const parsed = Date.parse(value);
  if (!Number.isFinite(parsed) || new Date(parsed).toISOString() !== normalized) return "calendar";
  return "valid";
}
