import type { MajikTicketErrorCode } from "../errors/errors.js";
import type { TicketRedemptionReceipt } from "./redemption-receipt.js";

/** Result of verifying receipt structure, signature, and independently trusted signer identity. */
export type TicketRedemptionReceiptVerifierResult =
  | { readonly status: "valid"; readonly receipt: TicketRedemptionReceipt }
  | { readonly status: "invalid" | "untrusted" | "indeterminate"; readonly reasonCode: MajikTicketErrorCode; readonly message: string };
