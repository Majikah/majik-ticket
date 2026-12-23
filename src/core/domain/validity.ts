/** Validity requested when drafting a ticket; expiry is always absolute. */
export interface TicketValidityRequest {
  readonly notBefore?: string;
  readonly expiresAt: string;
}

/** Validity snapshot carried by a finalized ticket document. */
export interface TicketValidity {
  readonly issuedAt: string;
  readonly notBefore?: string;
  readonly expiresAt: string;
}

/** Signed usage allowance; redemption counters live only in a separate store. */
export type TicketUsagePolicy =
  | { readonly mode: "single" }
  | { readonly mode: "limited"; readonly maxRedemptions: number }
  | { readonly mode: "unlimited" };
