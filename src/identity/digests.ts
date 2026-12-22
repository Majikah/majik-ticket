import {
  HASH_ALGORITHM_ID,
  MajikHash,
  type HashAlgorithmId,
  type MajikHashJSON,
} from "@majikah/majik-signature";

/**
 * MajikTicket digest alias. This deliberately reuses Majik Signature's
 * immutable value object instead of introducing a second digest registry.
 */
/** Public-key fingerprint type for one exact authority key descriptor. */
export type AuthorityKeyFingerprint = MajikHash;
/** Digest-bearing ticket field backed by Majik Signature's immutable value object. */
export type TicketDigest = MajikHash;
export type TicketDigestJSON = MajikHashJSON;
export type TicketDigestAlgorithm = HashAlgorithmId;

/** The initial digest choice recorded in the Phase 0 design baseline. */
export const DEFAULT_TICKET_DIGEST_ALGORITHM = HASH_ALGORITHM_ID.SHA3_512;

/** Create a digest using Majik Signature's public MajikHash API. */
export function createTicketDigest(
  input: Uint8Array | string,
  algorithm: TicketDigestAlgorithm = DEFAULT_TICKET_DIGEST_ALGORITHM,
): TicketDigest {
  return MajikHash.digest(input, algorithm);
}

/** Parse an algorithm-tagged digest using Majik Signature's strict parser. */
export function parseTicketDigest(input: unknown): TicketDigest {
  return MajikHash.fromJSON(input);
}

/** Type guard for an already constructed MajikHash value. */
export function isTicketDigest(value: unknown): value is TicketDigest {
  return value instanceof MajikHash;
}
