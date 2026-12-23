import { MajikTicket } from "../majik-ticket.js";
import { copyBytes } from "./primitives/bytes.js";
import type { MajikTicketOptions } from "../majik-ticket.js";
import type { MajikTicketDocument } from "../domain/ticket-document.js";
import type { TicketId, AuthorityId, IssuerId } from "../identity/ids.js";
import type { TicketProfileDescriptor } from "../domain/profiles.js";
import type { TicketValidity, TicketUsagePolicy } from "../domain/validity.js";

/**
 * Structural ticket information only. Inspection performs no signature,
 * authority-trust, revocation, eligibility, or redemption verification.
 */
export interface TicketInspection {
  readonly format: "MJKTIX";
  readonly protocolVersion: number;
  /** Present only when inspection began with serialized input containing a header. */
  readonly containerVersion?: number;
  readonly ticketId: TicketId;
  readonly authorityId: AuthorityId;
  readonly issuerId: IssuerId;
  readonly profile: TicketProfileDescriptor;
  readonly validity: TicketValidity;
  readonly usage: TicketUsagePolicy;
  readonly trustState: "unverified";
  readonly verificationStatus: "not_performed";
}

function createInspection(
  document: MajikTicketDocument,
  containerVersion?: number,
): TicketInspection {
  return Object.freeze({
    format: document.format,
    protocolVersion: document.protocolVersion,
    ...(containerVersion !== undefined ? { containerVersion } : {}),
    ticketId: document.ticketId,
    authorityId: document.authorityId,
    issuerId: document.issuerId,
    profile: document.profile,
    validity: document.validity,
    usage: document.usage,
    trustState: "unverified",
    verificationStatus: "not_performed",
  });
}

/**
 * Inspect the already-parsed document's structural fields. It does not run
 * verification and does not infer container version from an in-memory model.
 */
export function inspectTicket(document: MajikTicketDocument): TicketInspection {
  return createInspection(document);
}

/**
 * Parse and structurally inspect serialized bytes. Container version comes
 * from the exact input header; trust remains unverified after parsing.
 */
export async function inspectTicketBytes(
  input: Uint8Array | ArrayBuffer,
  options: MajikTicketOptions = {},
): Promise<TicketInspection> {
  const ticket = new MajikTicket(options);
  // Detection and parsing must use the same detached byte snapshot.
  const snapshot = copyBytes(input);
  const descriptor = ticket.detectProtocol(snapshot);
  const document = await ticket.parse(snapshot);
  return createInspection(document, descriptor.containerVersion);
}
