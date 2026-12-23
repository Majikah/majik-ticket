import { createHash, randomUUID } from "node:crypto";
import { MajikHash } from "@majikah/majik-signature";
import type {
  RedemptionLedgerCheckpoint,
  TicketRedemptionReceipt,
} from "../core/domain/redemption-receipt.js";
import type { TicketUsagePolicy, TicketValidity } from "../core/domain/validity.js";
import type { TicketDigest } from "../core/identity/digests.js";
import { assertTicketDigest } from "../core/identity/digests.js";
import {
  parseAuthorityId,
  parseRedemptionId,
  parseTicketId,
  parseVerifierId,
} from "../core/identity/ids.js";
import { MAJIK_TICKET_ERROR, TicketRedemptionError } from "../core/errors/errors.js";
import type { RedemptionConsumeRequest } from "../core/ports/redemption-store.js";
import {
  parseTicketRedemptionReceipt,
  serializeTicketRedemptionReceipt,
  validateTicketRedemptionReceipt,
} from "../core/protocol/v1/redemption-receipt.js";
import { assertCanonicalUtcTimestamp, isPlainRecord } from "../core/validation/common.js";
import { validateUsagePolicy } from "../core/validation/ticket.js";

const LEDGER_SCHEMA = "MJKTIX-REDEMPTION-LEDGER";
const LEDGER_VERSION = 1;
const LEDGER_DOMAIN = "MajikTicket/MJKTIX/V1/redemption-ledger-record\0";
export const MAX_LEDGER_BYTES = 4_194_304;
const MAX_LEDGER_RECORDS = 16_000;

interface StoredDigest {
  readonly alg: string;
  readonly hash: string;
}

interface StoredRequest {
  readonly authorityId: string;
  readonly ticketId: string;
  readonly ticketDigest: StoredDigest;
  readonly redemptionId: string;
  readonly verifierId: string;
  readonly usage: TicketUsagePolicy;
  readonly validity: TicketValidity;
  readonly redeemedAt: string;
  readonly checkedAt: string;
}

interface StoredRecordBody {
  readonly sequence: number;
  readonly previousHash: string;
  readonly request: StoredRequest;
  readonly ordinal: number;
  readonly remainingUses: number | null;
  readonly receipt: string;
  readonly imported: boolean;
}

export interface StoredRecord extends StoredRecordBody {
  readonly hash: string;
}

export interface LedgerState {
  readonly schema: typeof LEDGER_SCHEMA;
  readonly version: typeof LEDGER_VERSION;
  readonly ledgerId: string;
  readonly revision: number;
  readonly headHash: string;
  readonly records: readonly StoredRecord[];
}

export function storageError(message: string, cause?: unknown): TicketRedemptionError {
  return new TicketRedemptionError(message, MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR, cause);
}

export function createEmptyLedger(): LedgerState {
  const ledgerId = randomUUID();
  return Object.freeze({
    schema: LEDGER_SCHEMA,
    version: LEDGER_VERSION,
    ledgerId,
    revision: 0,
    headHash: genesisHash(ledgerId),
    records: Object.freeze([]),
  });
}

function genesisHash(ledgerId: string): string {
  return createHash("sha3-512").update("MajikTicket/MJKTIX/V1/redemption-ledger-genesis\0" + ledgerId).digest("hex");
}

export function canonicalJson(value: unknown): string {
  if (
    value === null ||
    typeof value === "string" ||
    typeof value === "boolean" ||
    (typeof value === "number" && Number.isSafeInteger(value))
  ) return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map((entry) => canonicalJson(entry)).join(",") + "]";
  if (isPlainRecord(value)) {
    return "{" + Object.keys(value).sort().map((key) => JSON.stringify(key) + ":" + canonicalJson(value[key])).join(",") + "}";
  }
  throw new TypeError("Redemption ledger contains a non-canonical JSON value.");
}

export function serializeLedgerSnapshot(state: LedgerState): Uint8Array {
  return new TextEncoder().encode(canonicalJson(state));
}

function hashRecord(body: StoredRecordBody): string {
  return createHash("sha3-512").update(LEDGER_DOMAIN).update(canonicalJson(body)).digest("hex");
}

function storeDigest(digest: TicketDigest): StoredDigest {
  assertTicketDigest(digest, "ticketDigest");
  const cbor = digest.toCBOR();
  return Object.freeze({
    alg: cbor.alg,
    hash: Buffer.from(cbor.hash).toString("base64"),
  });
}

function liveDigest(digest: StoredDigest): TicketDigest {
  if (typeof digest.alg !== "string" || typeof digest.hash !== "string") {
    throw storageError("Stored ticket digest is malformed.");
  }
  const bytes = Buffer.from(digest.hash, "base64");
  if (bytes.byteLength === 0 || bytes.toString("base64") !== digest.hash) {
    throw storageError("Stored ticket digest bytes are not canonical Base64.");
  }
  const value = MajikHashFromCbor(digest.alg, new Uint8Array(bytes));
  assertTicketDigest(value, "ledger.request.ticketDigest");
  return value;
}

function MajikHashFromCbor(alg: string, hash: Uint8Array): TicketDigest {
  return MajikHash.fromCBOR({ alg, hash });
}

export function normalizeRequest(request: RedemptionConsumeRequest): StoredRequest {
  parseAuthorityId(request.authorityId);
  parseTicketId(request.ticketId);
  parseRedemptionId(request.redemptionId);
  parseVerifierId(request.verifierId);
  assertTicketDigest(request.ticketDigest, "ticketDigest");
  validateUsagePolicy(request.usage);
  assertCanonicalUtcTimestamp(request.validity.issuedAt, "validity.issuedAt");
  assertCanonicalUtcTimestamp(request.validity.expiresAt, "validity.expiresAt");
  if (request.validity.notBefore !== undefined) assertCanonicalUtcTimestamp(request.validity.notBefore, "validity.notBefore");
  if (Date.parse(request.validity.expiresAt) <= Date.parse(request.validity.issuedAt)) {
    throw new TicketRedemptionError("Signed ticket validity interval is invalid.", MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED);
  }
  if (request.validity.notBefore !== undefined && Date.parse(request.validity.notBefore) >= Date.parse(request.validity.expiresAt)) {
    throw new TicketRedemptionError("Ticket notBefore must precede expiresAt.", MAJIK_TICKET_ERROR.REDEMPTION_NOT_AUTHORIZED);
  }
  assertCanonicalUtcTimestamp(request.redeemedAt, "redeemedAt");
  assertCanonicalUtcTimestamp(request.checkedAt, "checkedAt");
  return Object.freeze({
    authorityId: request.authorityId,
    ticketId: request.ticketId,
    ticketDigest: storeDigest(request.ticketDigest),
    redemptionId: request.redemptionId,
    verifierId: request.verifierId,
    usage: Object.freeze({ ...request.usage }),
    validity: Object.freeze({ ...request.validity }),
    redeemedAt: request.redeemedAt,
    checkedAt: request.checkedAt,
  });
}

export function stableRequest(request: StoredRequest): Omit<StoredRequest, "checkedAt"> {
  const { checkedAt: _checkedAt, ...stable } = request;
  return stable;
}

export function assertNewRequestTimeWindow(request: StoredRequest): void {
  const issuedAt = Date.parse(request.validity.issuedAt);
  const notBefore = request.validity.notBefore === undefined ? issuedAt : Date.parse(request.validity.notBefore);
  const redeemedAt = Date.parse(request.redeemedAt);
  const checkedAt = Date.parse(request.checkedAt);
  const expiresAt = Date.parse(request.validity.expiresAt);
  if (redeemedAt < issuedAt || redeemedAt < notBefore || checkedAt < redeemedAt || checkedAt < notBefore) {
    throw new TicketRedemptionError("Redemption attempt is before the signed validity window or after the current check time.", MAJIK_TICKET_ERROR.NOT_YET_VALID);
  }
  if (checkedAt >= expiresAt || redeemedAt >= expiresAt) {
    throw new TicketRedemptionError("Ticket expired before the new redemption could be committed.", MAJIK_TICKET_ERROR.TICKET_EXPIRED);
  }
}

export function assertImportedRequestTimeWindow(request: StoredRequest): void {
  const issuedAt = Date.parse(request.validity.issuedAt);
  const notBefore = request.validity.notBefore === undefined ? issuedAt : Date.parse(request.validity.notBefore);
  const redeemedAt = Date.parse(request.redeemedAt);
  const expiresAt = Date.parse(request.validity.expiresAt);
  if (redeemedAt < issuedAt || redeemedAt < notBefore || redeemedAt >= expiresAt) {
    throw new TicketRedemptionError("Imported receipt timestamp is outside the ticket's signed validity interval.", MAJIK_TICKET_ERROR.INVALID_TICKET);
  }
}

export function recordsForTicket(state: LedgerState, authorityId: string, ticketId: string): readonly StoredRecord[] {
  return state.records.filter((record) =>
    record.request.authorityId === authorityId && record.request.ticketId === ticketId
  );
}

export function assertTicketLedgerConsistency(
  records: readonly StoredRecord[],
  request: StoredRequest,
): void {
  for (let index = 0; index < records.length; index += 1) {
    const prior = records[index]!;
    if (
      prior.request.ticketDigest.alg !== request.ticketDigest.alg ||
      prior.request.ticketDigest.hash !== request.ticketDigest.hash ||
      canonicalJson(prior.request.usage) !== canonicalJson(request.usage) ||
      canonicalJson(prior.request.validity) !== canonicalJson(request.validity) ||
      prior.ordinal !== index + 1
    ) {
      throw storageError("Ticket identity, digest, usage, validity, or ordinal conflicts with existing ledger history.");
    }
  }
}

export function maximumRedemptions(usage: TicketUsagePolicy): number | null {
  if (usage.mode === "single") return 1;
  if (usage.mode === "limited") return usage.maxRedemptions;
  return null;
}

export function remainingAfterUse(usage: TicketUsagePolicy, ordinal: number): number | null {
  if (usage.mode === "unlimited") return null;
  return Math.max(0, (usage.mode === "single" ? 1 : usage.maxRedemptions) - ordinal);
}

function receiptMatchesRequest(
  receipt: TicketRedemptionReceipt,
  request: StoredRequest,
  ordinal: number,
): boolean {
  const payload = receipt.payload;
  return payload.authorityId === request.authorityId &&
    payload.ticketId === request.ticketId &&
    payload.ticketDigest.equals(liveDigest(request.ticketDigest)) &&
    payload.redemptionId === request.redemptionId &&
    payload.verifierId === request.verifierId &&
    payload.redeemedAt === request.redeemedAt &&
    payload.ordinal === ordinal &&
    canonicalJson(payload.usage) === canonicalJson(request.usage) &&
    canonicalJson(payload.validity) === canonicalJson(request.validity);
}

export function assertReceiptMatchesRequest(
  receipt: TicketRedemptionReceipt,
  request: StoredRequest,
  ordinal: number,
): void {
  if (!receiptMatchesRequest(receipt, request, ordinal)) {
    throw new TicketRedemptionError("Signed receipt payload does not match the exact atomic redemption allocation.", MAJIK_TICKET_ERROR.INVALID_SIGNATURE);
  }
}

export function parseReceiptBase64(value: string): TicketRedemptionReceipt {
  const bytes = Buffer.from(value, "base64");
  if (bytes.toString("base64") !== value) throw storageError("Stored receipt encoding is not canonical Base64.");
  return parseTicketRedemptionReceipt(new Uint8Array(bytes));
}

export function appendRecord(
  state: LedgerState,
  request: StoredRequest,
  ordinal: number,
  remainingUses: number | null,
  receiptBytes: Uint8Array,
  imported: boolean,
): LedgerState {
  if (state.records.length >= MAX_LEDGER_RECORDS) {
    throw new TicketRedemptionError("Redemption ledger reached its record limit; export or archive it before continuing.", MAJIK_TICKET_ERROR.INPUT_LIMIT_EXCEEDED);
  }
  const body: StoredRecordBody = {
    sequence: state.revision + 1,
    previousHash: state.headHash,
    request,
    ordinal,
    remainingUses,
    receipt: Buffer.from(receiptBytes).toString("base64"),
    imported,
  };
  const record: StoredRecord = Object.freeze({ ...body, hash: hashRecord(body) });
  return Object.freeze({
    ...state,
    revision: record.sequence,
    headHash: record.hash,
    records: Object.freeze([...state.records, record]),
  });
}

export function validateCheckpoint(checkpoint: RedemptionLedgerCheckpoint): void {
  if (
    !checkpoint ||
    checkpoint.schema !== "MJKTIX-REDEMPTION-CHECKPOINT" ||
    checkpoint.version !== 1 ||
    typeof checkpoint.ledgerId !== "string" ||
    !Number.isSafeInteger(checkpoint.revision) ||
    checkpoint.revision < 0 ||
    typeof checkpoint.headHash !== "string" ||
    !/^[0-9a-f]{128}$/.test(checkpoint.headHash)
  ) {
    throw storageError("Independent redemption checkpoint is malformed.");
  }
}

export function checkpointOf(state: LedgerState): RedemptionLedgerCheckpoint {
  return Object.freeze({
    schema: "MJKTIX-REDEMPTION-CHECKPOINT",
    version: 1,
    ledgerId: state.ledgerId,
    revision: state.revision,
    headHash: state.headHash,
  });
}

export function hashAtRevision(state: LedgerState, revision: number): string | undefined {
  if (revision === 0) return genesisHash(state.ledgerId);
  if (revision > state.records.length || revision < 0) return undefined;
  return state.records[revision - 1]?.hash;
}

export function decodeLedgerSnapshot(input: Uint8Array | ArrayBuffer): LedgerState {
  const bytes = input instanceof Uint8Array ? Uint8Array.from(input) : new Uint8Array(input.slice(0));
  if (bytes.byteLength === 0 || bytes.byteLength > MAX_LEDGER_BYTES) {
    throw storageError("Redemption snapshot is empty or exceeds its configured size limit.");
  }
  let parsed: unknown;
  let text: string;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    parsed = JSON.parse(text);
    if (canonicalJson(parsed) !== text) throw new TypeError("Snapshot JSON is not in canonical form or contains duplicate object members.");
  } catch (cause) {
    throw storageError("Redemption snapshot JSON is malformed or non-canonical.", cause);
  }
  if (!isPlainRecord(parsed)) throw storageError("Redemption snapshot root must be an object.");
  if (
    parsed.schema !== LEDGER_SCHEMA ||
    parsed.version !== LEDGER_VERSION ||
    typeof parsed.ledgerId !== "string" ||
    !Number.isSafeInteger(parsed.revision) ||
    (parsed.revision as number) < 0 ||
    typeof parsed.headHash !== "string" ||
    !Array.isArray(parsed.records) ||
    parsed.records.length > MAX_LEDGER_RECORDS ||
    parsed.revision !== parsed.records.length
  ) {
    throw storageError("Redemption snapshot header is malformed or unsupported.");
  }
  const ledgerId = parsed.ledgerId;
  let previousHash = genesisHash(ledgerId);
  const records: StoredRecord[] = [];
  const redemptionIds = new Set<string>();
  const ticketCounts = new Map<string, number>();
  for (let index = 0; index < parsed.records.length; index += 1) {
    const raw = parsed.records[index];
    if (!isPlainRecord(raw)) throw storageError("Redemption record must be a plain object.");
    const body = raw as unknown as StoredRecord;
    if (
      body.sequence !== index + 1 ||
      body.previousHash !== previousHash ||
      typeof body.hash !== "string" ||
      !/^[0-9a-f]{128}$/.test(body.hash) ||
      !isPlainRecord(body.request) ||
      typeof body.receipt !== "string" ||
      typeof body.imported !== "boolean" ||
      !Number.isSafeInteger(body.ordinal) ||
      (body.remainingUses !== null && (!Number.isSafeInteger(body.remainingUses) || body.remainingUses < 0))
    ) {
      throw storageError("Redemption record header or chain link is invalid.");
    }
    const request = normalizeStoredRequest(body.request);
    const recordBody: StoredRecordBody = {
      sequence: body.sequence,
      previousHash: body.previousHash,
      request,
      ordinal: body.ordinal,
      remainingUses: body.remainingUses,
      receipt: body.receipt,
      imported: body.imported,
    };
    if (hashRecord(recordBody) !== body.hash) throw storageError("Redemption hash chain integrity check failed.");
    if (redemptionIds.has(request.redemptionId)) throw storageError("Redemption ledger contains a duplicate redemption ID.");
    redemptionIds.add(request.redemptionId);
    const ticketKey = request.authorityId + "\0" + request.ticketId;
    const count = (ticketCounts.get(ticketKey) ?? 0) + 1;
    if (body.ordinal !== count) throw storageError("Redemption ledger contains a duplicate or non-sequential ticket ordinal.");
    const maximum = maximumRedemptions(request.usage);
    if (maximum !== null && count > maximum) throw storageError("Redemption ledger exceeds the signed ticket usage allowance.");
    const expectedRemaining = remainingAfterUse(request.usage, count);
    if (body.remainingUses !== expectedRemaining) throw storageError("Redemption ledger remaining-use value is inconsistent.");
    const receipt = parseReceiptBase64(body.receipt);
    assertReceiptMatchesRequest(receipt, request, body.ordinal);
    // Every committed entry for one ticket must preserve one digest and policy.
    const priorForTicket = records.filter((entry) => entry.request.authorityId === request.authorityId && entry.request.ticketId === request.ticketId);
    assertTicketLedgerConsistency(priorForTicket, request);
    assertNewRequestTimeWindowForState(request);
    ticketCounts.set(ticketKey, count);
    const record: StoredRecord = Object.freeze({ ...recordBody, hash: body.hash });
    records.push(record);
    previousHash = body.hash;
  }
  if (parsed.headHash !== previousHash) throw storageError("Redemption snapshot head hash does not match its final record.");
  return Object.freeze({
    schema: LEDGER_SCHEMA,
    version: LEDGER_VERSION,
    ledgerId,
    revision: parsed.revision as number,
    headHash: previousHash,
    records: Object.freeze(records),
  });
}

function normalizeStoredRequest(value: unknown): StoredRequest {
  if (!isPlainRecord(value) || !isPlainRecord(value.ticketDigest) || !isPlainRecord(value.usage) || !isPlainRecord(value.validity)) {
    throw storageError("Stored redemption request is malformed.");
  }
  const digest = value.ticketDigest as unknown as StoredDigest;
  const live = liveDigest(digest);
  const usage = value.usage as unknown as TicketUsagePolicy;
  validateUsagePolicy(usage);
  const validity = value.validity as unknown as TicketValidity;
  assertCanonicalUtcTimestamp(validity.issuedAt, "ledger.validity.issuedAt");
  assertCanonicalUtcTimestamp(validity.expiresAt, "ledger.validity.expiresAt");
  if (validity.notBefore !== undefined) assertCanonicalUtcTimestamp(validity.notBefore, "ledger.validity.notBefore");
  if (typeof value.redeemedAt !== "string" || typeof value.checkedAt !== "string") {
    throw storageError("Stored redemption timestamps are malformed.");
  }
  const request: StoredRequest = Object.freeze({
    authorityId: parseAuthorityId(value.authorityId),
    ticketId: parseTicketId(value.ticketId),
    ticketDigest: digest,
    redemptionId: parseRedemptionId(value.redemptionId),
    verifierId: parseVerifierId(value.verifierId),
    usage: Object.freeze({ ...usage }),
    validity: Object.freeze({ ...validity }),
    redeemedAt: value.redeemedAt,
    checkedAt: value.checkedAt,
  });
  assertCanonicalUtcTimestamp(request.redeemedAt, "ledger.redeemedAt");
  assertCanonicalUtcTimestamp(request.checkedAt, "ledger.checkedAt");
  assertTicketDigest(live, "ledger.ticketDigest");
  return request;
}

function assertNewRequestTimeWindowForState(request: StoredRequest): void {
  const redeemedAt = Date.parse(request.redeemedAt);
  const checkedAt = Date.parse(request.checkedAt);
  const issuedAt = Date.parse(request.validity.issuedAt);
  const notBefore = request.validity.notBefore === undefined ? issuedAt : Date.parse(request.validity.notBefore);
  const expiresAt = Date.parse(request.validity.expiresAt);
  if (redeemedAt < issuedAt || redeemedAt < notBefore || checkedAt < redeemedAt || checkedAt < notBefore || checkedAt >= expiresAt || redeemedAt >= expiresAt) {
    throw storageError("Stored redemption timestamp is outside its signed validity interval.");
  }
}

