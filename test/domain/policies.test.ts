import { describe, expect, it } from "vitest";
import { HASH_ALGORITHM_ID, MajikHash } from "@majikah/majik-signature";
import { parseAuthorityKeyId, parseMajikKeyFingerprint, parseSignerId } from "../../src/core/identity/ids.js";
import { validateTicketHolderPolicy, validateTicketSigningPolicy } from "../../src/core/validation/policy.js";

const holderFingerprint = parseMajikKeyFingerprint(btoa(String.fromCharCode(...new Uint8Array(32).fill(7))));

const policy = () => ({
  authoritySignerId: parseSignerId("event-owner"),
  issuerSignerId: parseSignerId("box-office"),
  authorityKeyId: parseAuthorityKeyId("authority-key-1"),
  issuerKeyId: parseAuthorityKeyId("issuer-key-1"),
  roster: {
    version: "roster-v1",
    digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA3_512),
  },
  requiredAlgorithms: ["classic:ed25519", "pq:ml-dsa-87"] as const,
  staff: { mode: "none" } as const,
});

describe("ticket signing and holder policies", () => {
  it("accepts the mandatory, distinct authority and issuer roles", () => {
    expect(() => validateTicketSigningPolicy(policy())).not.toThrow();
  });

  it("rejects issuer substitution for the authority role", () => {
    const value = policy();
    expect(() => validateTicketSigningPolicy({ ...value, issuerSignerId: value.authoritySignerId })).toThrow(/distinct signer identities/);
  });

  it("rejects one key entry satisfying both mandatory roles", () => {
    const value = policy();
    expect(() => validateTicketSigningPolicy({ ...value, issuerKeyId: value.authorityKeyId })).toThrow(/distinct key entries/);
  });

  it("rejects digests that do not use the selected MajikHash profile", () => {
    const value = policy();
    expect(() => validateTicketSigningPolicy({
      ...value,
      roster: { version: "roster-v1", digest: MajikHash.digest("roster", HASH_ALGORITHM_ID.SHA_256) },
    })).toThrow(/must use hash:sha3-512/);
  });

  it("rejects duplicate or unsupported algorithms rather than falling back", () => {
    const value = policy();
    expect(() => validateTicketSigningPolicy({ ...value, requiredAlgorithms: ["classic:ed25519", "classic:ed25519"] as const })).toThrow();
    expect(() => validateTicketSigningPolicy({ ...value, requiredAlgorithms: ["classic:x25519"] as never })).toThrow();
    expect(() => validateTicketSigningPolicy({ ...value, requiredAlgorithms: [] as never })).toThrow();
  });

  it("rejects staff identities that collide with a mandatory signer", () => {
    const value = policy();
    expect(() => validateTicketSigningPolicy({
      ...value,
      staff: { mode: "explicit", requiredSignerIds: [value.authoritySignerId] },
    })).toThrow(/distinct from authority and issuer/);
  });

  it("validates threshold and bearer/bound-holder requirements", () => {
    const value = policy();
    expect(() => validateTicketSigningPolicy({
      ...value,
      staff: { mode: "threshold", groupId: "gate-staff", rosterVersion: "v1", requiredCount: 2 },
    })).not.toThrow();
    expect(() => validateTicketSigningPolicy({
      ...value,
      staff: { mode: "threshold", groupId: "gate-staff", rosterVersion: "v1", requiredCount: 0 },
    })).toThrow();
    expect(() => validateTicketHolderPolicy({ mode: "bearer", acceptance: "none" })).not.toThrow();
    expect(() => validateTicketHolderPolicy({ mode: "bound", holderRef: "holder-1", publicKeyFingerprint: holderFingerprint, acceptance: "required" })).not.toThrow();
    expect(() => validateTicketHolderPolicy({ mode: "bearer", acceptance: "required" } as never)).toThrow();
  });
});
