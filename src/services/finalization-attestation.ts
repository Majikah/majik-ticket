import { encodeDeterministicCbor } from "../cbor/deterministic-cbor.js";
import type { DeterministicCborValue } from "../cbor/deterministic-cbor.js";
import type { TicketDocumentData } from "../domain/types.js";
import type { TicketSignerProofReference } from "../domain/proofs.js";
import type { AuthoritySignerRosterSnapshot } from "../ports/authority-manifest.js";
import type { TicketDigest } from "../identity/digests.js";

/**
 * Rebuild the exact V1 authority finalization-attestation transcript.
 *
 * This is shared protocol logic: its canonical fields and domain separator
 * must remain byte-for-byte aligned with the issuance coordinator.
 */
export function buildFinalizationAttestationBytes(input: {
  readonly ticket: TicketDocumentData;
  readonly payloadDigest: TicketDigest;
  readonly roster: AuthoritySignerRosterSnapshot;
  readonly envelopeDigest: TicketDigest;
  readonly sealDigest: TicketDigest;
  readonly references: readonly TicketSignerProofReference[];
  readonly sealTimestamp: string;
  readonly sealedBy: string;
}): Uint8Array {
  const proofValues = [...input.references]
    .sort((a, b) => compareUtf8(a.signerId, b.signerId))
    .map((entry) => new Map<number, DeterministicCborValue>([
      [0, entry.signerId],
      [1, entry.keyId],
      [2, entry.keyFingerprint],
      [3, entry.role],
      [4, entry.purpose],
      [5, [...entry.algorithms].sort(compareUtf8)],
    ]));
  const body = encodeDeterministicCbor(new Map<number, DeterministicCborValue>([
    [0, "MJKTIX-FINALIZATION-ATTESTATION"],
    [1, 1],
    [2, 1],
    [3, 1],
    [4, input.ticket.ticketId],
    [5, digestToCbor(input.payloadDigest)],
    [6, digestToCbor(input.envelopeDigest)],
    [7, digestToCbor(input.sealDigest)],
    [8, input.ticket.authorityId],
    [9, input.ticket.issuerId],
    [10, input.roster.version],
    [11, digestToCbor(input.roster.digest)],
    [12, [...input.ticket.signingPolicy.requiredAlgorithms].sort(compareUtf8)],
    [13, proofValues],
    [14, input.ticket.validity.expiresAt],
    [15, input.sealTimestamp],
    [16, input.sealedBy],
  ]));
  const domain = new TextEncoder().encode("MajikTicket/MJKTIX/V1/finalization-attestation\0");
  return concatBytes(domain, body);
}

/** Return a detached algorithm-tagged hash map for canonical CBOR. */
function digestToCbor(digest: TicketDigest): DeterministicCborValue {
  const value = digest.toCBOR();
  return new Map<string, DeterministicCborValue>([
    ["alg", value.alg],
    ["hash", Uint8Array.from(value.hash)],
  ]);
}

function concatBytes(prefix: Uint8Array, payload: Uint8Array): Uint8Array {
  const output = new Uint8Array(prefix.byteLength + payload.byteLength);
  output.set(prefix, 0);
  output.set(payload, prefix.byteLength);
  return output;
}

function compareUtf8(left: string, right: string): number {
  const encoder = new TextEncoder();
  const a = encoder.encode(left);
  const b = encoder.encode(right);
  const length = Math.min(a.length, b.length);
  for (let index = 0; index < length; index += 1) {
    if (a[index] !== b[index]) return a[index]! - b[index]!;
  }
  return a.length - b.length;
}
