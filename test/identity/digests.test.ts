import { describe, expect, it } from "vitest";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import {
  DEFAULT_TICKET_DIGEST_ALGORITHM,
  createTicketDigest,
  assertTicketDigest,
  isTicketDigest,
  parseTicketDigest,
} from "../../src/core/identity/digests.js";

describe("MajikHash integration", () => {
  it("uses the Phase 0 SHA3-512 digest profile through MajikHash", () => {
    const digest = createTicketDigest("majik-ticket-phase-1");
    expect(digest).toBeInstanceOf(MajikHash);
    expect(digest.alg).toBe(HASH_ALGORITHM_ID.SHA3_512);
    expect(digest.byteLength).toBe(64);
    expect(DEFAULT_TICKET_DIGEST_ALGORITHM).toBe(HASH_ALGORITHM_ID.SHA3_512);
  });

  it("preserves the explicit algorithm identifier through JSON parsing", () => {
    const digest = createTicketDigest(new Uint8Array([1, 2, 3]));
    expect(parseTicketDigest(digest.toJSON()).equals(digest)).toBe(true);
  });

  it("rejects an otherwise valid MajikHash using a non-selected digest algorithm", () => {
    expect(() => assertTicketDigest(
      MajikHash.digest("legacy", HASH_ALGORITHM_ID.SHA_256),
      "test.digest",
    )).toThrow(/must use hash:sha3-512/);
    expect(() => assertTicketDigest(createTicketDigest("current"), "test.digest")).not.toThrow();
  });

  it("does not infer an algorithm from digest length", () => {
    expect(() => parseTicketDigest({ alg: "hash:unknown", hash: "00".repeat(64) })).toThrow();
  });

  it("recognizes only MajikHash instances as digest values", () => {
    expect(isTicketDigest(createTicketDigest("x"))).toBe(true);
    expect(isTicketDigest({ alg: "hash:sha3-512", hash: "00".repeat(64) })).toBe(false);
  });
});
