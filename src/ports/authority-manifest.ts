import { HASH_ALGORITHM_ID } from "@majikah/majik-signature";
import type { AuthorityId, SignerId } from "../identity/ids.js";
import type { TicketDigest } from "../identity/digests.js";
import { createTicketDigest } from "../identity/digests.js";
import type { TicketSignerIdentity } from "../domain/types.js";
import { encodeDeterministicCbor } from "../cbor/deterministic-cbor.js";
import type { DeterministicCborValue } from "../cbor/deterministic-cbor.js";

/** One authority-authenticated signer group used by all-of and threshold policies. */
export interface TicketSignerRosterGroup {
  readonly groupId: string;
  readonly signerIds: readonly SignerId[];
}

/**
 * Public, versioned authority signer-roster snapshot.
 *
 * A resolver MUST return status "authenticated" only after it has verified the
 * roster signature and its key-transition chain against an authority trust
 * anchor provisioned independently of the ticket. The digest is recomputed by
 * MajikTicket from the normalized public snapshot before it is used.
 */
export interface AuthoritySignerRosterSnapshot {
  readonly authorityId: AuthorityId;
  readonly version: string;
  readonly issuedAt: string;
  readonly expiresAt?: string;
  readonly digest: TicketDigest;
  readonly signers: readonly TicketSignerIdentity[];
  readonly groups: readonly TicketSignerRosterGroup[];
}

/** Roster lookup is explicitly trust-bearing; non-authenticated states fail closed. */
export type AuthoritySignerRosterResolution =
  | { readonly status: "authenticated"; readonly roster: AuthoritySignerRosterSnapshot }
  | { readonly status: "missing" | "stale" | "invalid"; readonly reason: string };

/** Injected by the authority integration (for example, MajikEvent); no domain import is permitted. */
export interface AuthoritySignerRosterResolver {
  resolveRoster(
    authorityId: AuthorityId,
    expected: { readonly version: string; readonly digest: TicketDigest },
  ): Promise<AuthoritySignerRosterResolution>;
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

function signerToCbor(signer: TicketSignerIdentity): DeterministicCborValue {
  const keys = [...(signer.verificationKeys ?? [])]
    .sort((a, b) => compareUtf8(a.id, b.id))
    .map((entry) => new Map<string, DeterministicCborValue>([
      ["id", entry.id],
      ["publicKey", entry.publicKey],
    ]));
  return new Map<number, DeterministicCborValue>([
    [0, signer.signerId],
    [1, signer.role],
    [2, signer.keyId],
    [3, signer.publicKeyFingerprint],
    [4, [...signer.algorithmCapabilities].sort(compareUtf8)],
    [5, keys],
    [6, signer.principalId ?? null],
    [7, [...(signer.scopes ?? [])].sort(compareUtf8)],
    [8, signer.notBefore ?? null],
    [9, signer.expiresAt ?? null],
  ]);
}

/**
 * Compute the canonical SHA3-512 digest for a normalized authority roster.
 *
 * The domain string and fixed integer-keyed map make the digest independent of
 * property insertion order and disjoint from ticket-payload digest scopes.
 */
export function createAuthoritySignerRosterDigest(
  roster: Pick<AuthoritySignerRosterSnapshot, "authorityId" | "version" | "issuedAt" | "expiresAt" | "signers" | "groups">,
): TicketDigest {
  const signers = [...roster.signers]
    .sort((a, b) => compareUtf8(a.signerId, b.signerId))
    .map(signerToCbor);
  const groups = [...roster.groups]
    .sort((a, b) => compareUtf8(a.groupId, b.groupId))
    .map((group) => new Map<number, DeterministicCborValue>([
      [0, group.groupId],
      [1, [...group.signerIds].sort(compareUtf8)],
    ]));
  const body = encodeDeterministicCbor(new Map<number, DeterministicCborValue>([
    [0, "MJKTIX-AUTHORITY-SIGNER-ROSTER"],
    [1, 1],
    [2, roster.authorityId],
    [3, roster.version],
    [4, roster.issuedAt],
    [5, roster.expiresAt ?? null],
    [6, signers],
    [7, groups],
  ]));
  const domain = new TextEncoder().encode("MajikTicket/MJKTIX/V1/authority-signer-roster\0");
  const bytes = new Uint8Array(domain.byteLength + body.byteLength);
  bytes.set(domain, 0);
  bytes.set(body, domain.byteLength);
  return createTicketDigest(bytes, HASH_ALGORITHM_ID.SHA3_512);
}
