import { describe, expect, it } from "vitest";
import {
  createEmptyLedger,
  decodeLedgerSnapshot,
  serializeLedgerSnapshot,
} from "../../src/adapters/file-redemption-ledger.js";

describe("file redemption ledger codec", () => {
  it("round-trips canonical snapshots and rejects non-canonical JSON", () => {
    const ledger = createEmptyLedger();
    const bytes = serializeLedgerSnapshot(ledger);
    const decoded = decodeLedgerSnapshot(bytes);

    expect(decoded).toEqual(ledger);
    expect(serializeLedgerSnapshot(decoded)).toEqual(bytes);

    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    expect(() => decodeLedgerSnapshot(new TextEncoder().encode(" " + text))).toThrow(
      "Redemption snapshot JSON is malformed or non-canonical.",
    );
  });

  it("detaches decoded ledger state from the caller's serialized buffer", () => {
    const ledger = createEmptyLedger();
    const bytes = serializeLedgerSnapshot(ledger);
    const expected = Uint8Array.from(bytes);
    const decoded = decodeLedgerSnapshot(bytes);

    bytes.fill(0);

    expect(serializeLedgerSnapshot(decoded)).toEqual(expected);
  });
});
