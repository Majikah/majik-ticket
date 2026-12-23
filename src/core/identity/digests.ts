import type { MajikKeyFingerprint } from "@majikah/majik-key";
import {
  HASH_ALGORITHM_ID,
  MajikHash,
  type HashAlgorithmId,
  type MajikHashJSON,
} from "@majikah/majik-signature";
import { MajikTicketValidationError, MAJIK_TICKET_ERROR } from "../errors/errors.js";

/**
 * MajikTicket digest alias. This deliberately reuses Majik Signature's
 * immutable value object instead of introducing a second digest registry.
 */
/** Public-key fingerprint type for one exact authority key descriptor. */
export type AuthorityKeyFingerprint = MajikKeyFingerprint;
/** Digest-bearing ticket field backed by Majik Signature's immutable value object. */
export type TicketDigest = MajikHash;
/** JSON representation produced and consumed by Majik Signature's MajikHash type. */
export type TicketDigestJSON = MajikHashJSON;
/** Hash algorithm identifier accepted when creating a ticket digest. */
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

/**
 * Assert the selected Phase 0 digest profile. The algorithm remains explicitly
 * attached to the MajikHash; length-based or implicit algorithm inference is
 * never performed.
 */
export function assertTicketDigest(
  value: unknown,
  field: string,
): asserts value is TicketDigest {
  if (!(value instanceof MajikHash)) {
    throw new MajikTicketValidationError(
      `${field} must be a MajikHash value.`,
      field,
      MAJIK_TICKET_ERROR.INVALID_POLICY,
    );
  }
  if (value.alg !== DEFAULT_TICKET_DIGEST_ALGORITHM) {
    throw new MajikTicketValidationError(
      `${field} must use ${DEFAULT_TICKET_DIGEST_ALGORITHM}.`,
      field,
      MAJIK_TICKET_ERROR.ALGORITHM_POLICY_MISMATCH,
    );
  }
}
