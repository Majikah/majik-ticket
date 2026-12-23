import type { TicketRedemptionReceipt } from "../domain/redemption-receipt.js";

/** Transport-neutral receipt exchange. HTTPS/cloud and local-network transports are application adapters. */
export interface RedemptionSyncTransport {
  readonly peerId: string;
  pull(request: {
    readonly authorityIds: readonly string[];
    readonly afterCursor?: string;
    readonly limit: number;
  }): Promise<{
    readonly receipts: readonly Uint8Array[];
    readonly nextCursor?: string;
  }>;
  push(request: {
    readonly authorityIds: readonly string[];
    readonly receipts: readonly Uint8Array[];
  }): Promise<{
    readonly acceptedReceiptDigests: readonly string[];
    readonly rejected: readonly { readonly digest: string; readonly reason: string }[];
  }>;
}

/** A store that can enumerate its committed receipts for synchronization. */
export interface RedemptionReceiptSyncStore {
  listReceipts(): Promise<readonly Uint8Array[]>;
  importReceipt(
    input: Uint8Array | ArrayBuffer,
    options: {
      readonly verifyReceipt: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
      readonly verifyTicketBinding: (receipt: TicketRedemptionReceipt) => Promise<boolean>;
    },
  ): Promise<
    | { readonly status: "imported" | "already-present"; readonly redemptionId: string; readonly ordinal: number }
    | { readonly status: "conflict"; readonly redemptionId: string; readonly reason: string }
  >;
}
