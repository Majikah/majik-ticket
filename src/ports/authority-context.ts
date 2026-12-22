import type { AuthorityContextReference } from "../domain/types.js";
import type { AuthorityContextFreshness } from "../domain/results.js";

/** Authenticated profile context returned independently from the ticket document. */
export interface AuthorityContextSnapshot {
  readonly reference: AuthorityContextReference;
  readonly freshness: AuthorityContextFreshness;
  readonly issuedAt: string;
  readonly effectiveAt: string;
  readonly payload: unknown;
}

/** Discriminated context-resolution result; stale/missing state is never hidden. */
export type AuthorityContextResolution =
  | { readonly status: "current"; readonly snapshot: AuthorityContextSnapshot }
  | { readonly status: "stale"; readonly snapshot: AuthorityContextSnapshot }
  | { readonly status: "missing"; readonly reason: string }
  | { readonly status: "incomplete"; readonly reason: string; readonly missingRevisions: readonly number[] }
  | { readonly status: "forked"; readonly reason: string }
  | { readonly status: "invalid"; readonly reason: string };

/** Provider port implemented by the owning domain (MajikEvent for event context). */
export interface AuthorityContextResolver {
  resolve(reference: AuthorityContextReference): Promise<AuthorityContextResolution>;
}
