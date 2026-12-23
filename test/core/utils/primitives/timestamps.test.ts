import { describe, expect, it } from "vitest";
import { canonicalUtcTimestampStatus } from "../../../../src/core/utils/primitives/timestamps.js";

describe("canonical UTC timestamp primitive", () => {
  it("accepts timestamps with optional zero-millisecond precision", () => {
    expect(canonicalUtcTimestampStatus("2026-12-23T08:00:00Z", "optional-milliseconds")).toBe("valid");
    expect(canonicalUtcTimestampStatus("2026-12-23T08:00:00.000Z", "optional-milliseconds")).toBe("valid");
  });

  it("requires exactly three millisecond digits for V1 event timestamps", () => {
    expect(canonicalUtcTimestampStatus("2026-12-23T08:00:00.000Z", "exact-milliseconds")).toBe("valid");
    expect(canonicalUtcTimestampStatus("2026-12-23T08:00:00.123Z", "exact-milliseconds")).toBe("valid");
    expect(canonicalUtcTimestampStatus("2026-12-23T08:00:00Z", "exact-milliseconds")).toBe("format");
    expect(canonicalUtcTimestampStatus("2026-12-23T08:00:00.00Z", "exact-milliseconds")).toBe("format");
  });

  it("rejects offsets, locale forms, and impossible calendar dates", () => {
    expect(canonicalUtcTimestampStatus("2026-12-23T08:00:00+08:00", "optional-milliseconds")).toBe("format");
    expect(canonicalUtcTimestampStatus("December 23, 2026", "optional-milliseconds")).toBe("format");
    expect(canonicalUtcTimestampStatus("2026-02-30T08:00:00Z", "optional-milliseconds")).toBe("calendar");
    expect(canonicalUtcTimestampStatus(undefined, "optional-milliseconds")).toBe("format");
  });
});
