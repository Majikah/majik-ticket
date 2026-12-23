import type { TicketId, VerifierId, RedemptionId } from "../identity/ids.js";
import type { TicketDigest } from "../identity/digests.js";
import type { MajikTicketErrorCode } from "../errors/errors.js";
import type { TicketRedemptionReceipt } from "./redemption-receipt.js";

/** Freshness of independently supplied authority context. */
export type AuthorityContextFreshness =
  | "current"
  | "stale"
  | "missing"
  | "incomplete"
  | "invalid";

/** Successful verification is distinct from contextual or stateful redemption. */
export interface ValidTicketVerificationResult {
  readonly status: "valid";
  readonly eligible: true;
  readonly ticketId: TicketId;
  /** Canonical SHA3-512 digest of the exact signed ticket payload that was verified. */
  readonly payloadDigest: TicketDigest;
  readonly verifiedAt: string;
  readonly authorityTrusted: true;
  readonly contextFreshness: AuthorityContextFreshness;
  readonly satisfiedPurposes: readonly string[];
}

/** A definitive failed verification outcome. */
export interface FailedTicketVerificationResult {
  readonly status:
    | "invalid"
    | "ineligible"
    | "expired"
    | "not-yet-valid"
    | "revoked"
    | "untrusted"
    | "policy-incomplete";
  readonly eligible: false;
  readonly ticketId: TicketId;
  readonly verifiedAt: string;
  readonly reasonCode: MajikTicketErrorCode;
  readonly message: string;
}

/** Verification could not establish current eligibility from available inputs. */
export interface IndeterminateTicketVerificationResult {
  readonly status: "indeterminate";
  readonly eligible: false;
  readonly ticketId: TicketId;
  readonly verifiedAt: string;
  readonly reasonCode: MajikTicketErrorCode;
  readonly message: string;
  readonly contextFreshness: AuthorityContextFreshness;
}

/** Complete, discriminated ticket-verification result. */
export type TicketVerificationResult =
  | ValidTicketVerificationResult
  | FailedTicketVerificationResult
  | IndeterminateTicketVerificationResult;

/** Authorization result for a caller-supplied gate/resource context. */
export type TicketAuthorizationResult =
  | {
      readonly status: "authorized";
      readonly ticketId: TicketId;
      readonly reasons: readonly string[];
    }
  | {
      readonly status: "denied";
      readonly ticketId: TicketId;
      readonly reasonCode: MajikTicketErrorCode;
      readonly reasons: readonly string[];
    }
  | {
      readonly status: "indeterminate";
      readonly ticketId: TicketId;
      readonly reasonCode: MajikTicketErrorCode;
      readonly reasons: readonly string[];
    };

/** Stable, persistable identity and timestamp for one logical redemption attempt. */
export interface TicketRedemptionAttempt {
  readonly redemptionId: RedemptionId;
  readonly redeemedAt: string;
}

/** Result after an atomic redemption-store operation. */
export type RedemptionResult =
  | {
      readonly status: "redeemed";
      readonly ticketId: TicketId;
      readonly ticketDigest: TicketDigest;
      readonly redemptionId: RedemptionId;
      readonly verifierId: VerifierId;
      readonly redeemedAt: string;
      /** One-based use ordinal allocated by the store. */
      readonly ordinal: number;
      readonly remainingUses: number | null;
      /** True when the store returned the original commit for an exact retry. */
      readonly replayed: boolean;
      /** Signed and durably persisted receipt for this committed use. */
      readonly receipt: TicketRedemptionReceipt;
    }
  | {
      readonly status: "duplicate" | "exhausted";
      readonly ticketId: TicketId;
      readonly redemptionId: RedemptionId;
      readonly reasonCode: MajikTicketErrorCode;
      readonly remainingUses: number | null;
    }
  | {
      readonly status: "conflict";
      readonly ticketId: TicketId;
      readonly redemptionId: RedemptionId;
      readonly reasonCode: MajikTicketErrorCode;
    };
