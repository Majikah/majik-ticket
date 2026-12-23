import type { TicketRedemptionReceipt } from "../domain/redemption-receipt.js";
import { validateTicketRedemptionReceipt, serializeTicketRedemptionReceipt } from "../protocol/v1/redemption-receipt.js";
import type { TicketDigest } from "../identity/digests.js";
import { assertTicketDigest } from "../identity/digests.js";

/** Machine-readable conflict found while combining independent receipt ledgers. */
export interface RedemptionMergeConflict {
  readonly code:
    | "REDEMPTION_ID_COLLISION"
    | "ORDINAL_COLLISION"
    | "TICKET_DIGEST_MISMATCH"
    | "USAGE_POLICY_MISMATCH"
    | "VALIDITY_MISMATCH"
    | "ORDINAL_GAP"
    | "INVALID_RECEIPT";
  readonly authorityId: string;
  readonly ticketId: string;
  readonly message: string;
  readonly redemptionIds: readonly string[];
}

/** Deterministic merge result. Conflicts never receive an automatic winner. */
export interface RedemptionReceiptMergeResult {
  readonly status: "merged" | "conflict";
  readonly receipts: readonly TicketRedemptionReceipt[];
  readonly serializedReceipts: readonly Uint8Array[];
  readonly duplicateCount: number;
  readonly conflicts: readonly RedemptionMergeConflict[];
}

/**
 * Validate and reconcile independently collected signed receipts.
 *
 * Exact duplicates are collapsed. A repeated ID with different signed bytes,
 * two IDs claiming one ordinal, divergent ticket claims, or missing ordinal
 * history is surfaced as a conflict. No last-write-wins behavior is permitted.
 */
export async function reconcileRedemptionReceipts(
  input: readonly (Uint8Array | ArrayBuffer)[],
  options: {
    readonly verifyReceipt: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
    readonly verifyTicketBinding: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
  },
): Promise<RedemptionReceiptMergeResult> {
  if (!Array.isArray(input) || input.length > 100_000) throw new RangeError("Receipt merge input exceeds its configured limit.");
  const byRedemptionId = new Map<string, { receipt: TicketRedemptionReceipt; bytes: Uint8Array }>();
  const conflicts: RedemptionMergeConflict[] = [];
  let duplicateCount = 0;

  for (const item of input) {
    try {
      const bytes = item instanceof Uint8Array ? Uint8Array.from(item) : new Uint8Array(item.slice(0));
      const receipt = (await import("../protocol/v1/redemption-receipt.js")).parseTicketRedemptionReceipt(bytes);
      validateTicketRedemptionReceipt(receipt);
      if (!await options.verifyReceipt(receipt)) throw new Error("Receipt signer signature is not trusted.");
      if (!await options.verifyTicketBinding(receipt)) throw new Error("Receipt does not bind to the originating finalized ticket.");
      const id = receipt.payload.redemptionId;
      const existing = byRedemptionId.get(id);
      if (existing) {
        if (!equalBytes(existing.bytes, serializeTicketRedemptionReceipt(receipt))) {
          conflicts.push(conflict(receipt, "REDEMPTION_ID_COLLISION", "One redemption ID is bound to different signed receipt content.", [id]));
        } else {
          duplicateCount += 1;
        }
      } else {
        byRedemptionId.set(id, { receipt, bytes: serializeTicketRedemptionReceipt(receipt) });
      }
    } catch (error) {
      conflicts.push({
        code: "INVALID_RECEIPT",
        authorityId: "",
        ticketId: "",
        message: error instanceof Error ? error.message : "Receipt could not be validated.",
        redemptionIds: [],
      });
    }
  }

  const byTicket = new Map<string, { receipt: TicketRedemptionReceipt; bytes: Uint8Array }[]>();
  for (const entry of byRedemptionId.values()) {
    const payload = entry.receipt.payload;
    const key = payload.authorityId + "\0" + payload.ticketId;
    const entries = byTicket.get(key) ?? [];
    entries.push(entry);
    byTicket.set(key, entries);
  }

  for (const entries of byTicket.values()) {
    entries.sort((a, b) => a.receipt.payload.ordinal - b.receipt.payload.ordinal);
    const first = entries[0]!.receipt.payload;
    assertTicketDigest(first.ticketDigest, "receipt.ticketDigest");
    const ordinalOwners = new Map<number, string>();
    for (const entry of entries) {
      const payload = entry.receipt.payload;
      if (!payload.ticketDigest.equals(first.ticketDigest)) {
        conflicts.push(conflict(entry.receipt, "TICKET_DIGEST_MISMATCH", "Receipts for one ticket ID contain different canonical ticket digests.", entries.map((value) => value.receipt.payload.redemptionId)));
      }
      if (stableJson(payload.usage) !== stableJson(first.usage)) {
        conflicts.push(conflict(entry.receipt, "USAGE_POLICY_MISMATCH", "Receipts for one ticket contain different signed usage policies.", entries.map((value) => value.receipt.payload.redemptionId)));
      }
      if (stableJson(payload.validity) !== stableJson(first.validity)) {
        conflicts.push(conflict(entry.receipt, "VALIDITY_MISMATCH", "Receipts for one ticket contain different signed validity snapshots.", entries.map((value) => value.receipt.payload.redemptionId)));
      }
      const owner = ordinalOwners.get(payload.ordinal);
      if (owner && owner !== payload.redemptionId) {
        conflicts.push(conflict(entry.receipt, "ORDINAL_COLLISION", "Two distinct redemption IDs claim the same ticket ordinal.", [owner, payload.redemptionId]));
      } else {
        ordinalOwners.set(payload.ordinal, payload.redemptionId);
      }
    }
    if (entries.length > 0) {
      const maximum = first.usage.mode === "single" ? 1 : first.usage.mode === "limited" ? first.usage.maxRedemptions : Number.POSITIVE_INFINITY;
      if (entries.length > maximum) {
        conflicts.push(conflict(entries[0]!.receipt, "ORDINAL_COLLISION", "Merged redemption count exceeds the ticket's signed usage allowance.", entries.map((value) => value.receipt.payload.redemptionId)));
      }
      for (let index = 0; index < entries.length; index += 1) {
        const expected = index + 1;
        const actual = entries[index]!.receipt.payload.ordinal;
        if (actual !== expected) {
          conflicts.push(conflict(entries[index]!.receipt, "ORDINAL_GAP", "Receipt history is incomplete; import missing prior ordinals before merging this ticket.", entries.map((value) => value.receipt.payload.redemptionId)));
          break;
        }
      }
    }
  }

  const ordered = [...byRedemptionId.values()].sort((a, b) => {
    const left = a.receipt.payload;
    const right = b.receipt.payload;
    return compare(left.authorityId, right.authorityId) ||
      compare(left.ticketId, right.ticketId) ||
      left.ordinal - right.ordinal;
  });
  const uniqueConflicts = deduplicateConflicts(conflicts);
  return Object.freeze({
    status: uniqueConflicts.length === 0 ? "merged" : "conflict",
    receipts: Object.freeze(ordered.map((entry) => entry.receipt)),
    serializedReceipts: Object.freeze(ordered.map((entry) => Uint8Array.from(entry.bytes))),
    duplicateCount,
    conflicts: Object.freeze(uniqueConflicts),
  });
}

function conflict(
  receipt: TicketRedemptionReceipt,
  code: RedemptionMergeConflict["code"],
  message: string,
  redemptionIds: readonly string[],
): RedemptionMergeConflict {
  return Object.freeze({
    code,
    authorityId: receipt.payload.authorityId,
    ticketId: receipt.payload.ticketId,
    message,
    redemptionIds: Object.freeze([...new Set(redemptionIds)].sort(compare)),
  });
}

function deduplicateConflicts(conflicts: readonly RedemptionMergeConflict[]): RedemptionMergeConflict[] {
  const result = new Map<string, RedemptionMergeConflict>();
  for (const item of conflicts) {
    const key = [item.code, item.authorityId, item.ticketId, item.redemptionIds.join(",")].join("\0");
    if (!result.has(key)) result.set(key, item);
  }
  return [...result.values()];
}

function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return "[" + value.map(stableJson).join(",") + "]";
  const record = value as Record<string, unknown>;
  return "{" + Object.keys(record).sort(compare).map((key) => JSON.stringify(key) + ":" + stableJson(record[key])).join(",") + "}";
}

function equalBytes(left: Uint8Array, right: Uint8Array): boolean {
  return left.byteLength === right.byteLength && left.every((value, index) => value === right[index]);
}

function compare(left: string, right: string): number {
  return left < right ? -1 : left > right ? 1 : 0;
}
