# Phase 4 — Offline Verification and Eligibility Evaluation

**Implementation status:** merged in PR #22. The maintainer confirmed that the full test suite passes; typecheck and build results are not separately recorded in this plan.

## Goal

Provide a consumer-side MJKTIX V1 verifier that establishes cryptographic authenticity and current eligibility using the ticket plus independently provisioned local trust, status, and authority-context data. Verification remains stateless and separate from redemption.

## Delivered components

- MajikTicketVerificationService: concrete TicketVerifierPort implementation for finalized MJKTIX V1 documents. MajikTicketVerifier remains the public delegating façade.
- TicketStatusResolver: local status / revocation lookup with explicit active, revoked, missing, stale, and invalid states.
- TicketEligibilityEvaluator: profile / application evaluator for event, gate, venue, route, queue, resource, and other caller context.
- Shared V1 signer-purpose transcript and finalization-attestation transcript builders used by issuance and verification.
- Authority-context fork result handling and a dedicated error code.
- Typed ineligible result distinct from cryptographic invalidity and unavailable (indeterminate) state.

## Verification sequence

1. Require a structurally finalized MJKTIX V1 document; unsupported format / version and missing proofs fail closed.
2. Rebuild the exact canonical V1 payload using registered profile schemas and compute the SHA3-512 MajikHash digest.
3. Validate proof structure, signer role / purpose linkage, key and fingerprint uniqueness, exact required algorithm set, holder policy, and envelope / attestation bindings.
4. Verify the Majik Signature V2 envelope seal and issuer-authenticated envelope-policy commitment.
5. Resolve the authority identity through independent trust and resolve the ticket-pinned authenticated roster. Recompute the normalized roster digest and enforce roster version, authority, validity, signer identity, and group constraints.
6. Resolve every authority, issuer, staff, and included holder signer identity. Verify every record using Majik Signature V2 against the exact trusted public keys and algorithm set.
7. Rebuild the authority finalization-attestation transcript from canonical ticket data, authenticated roster, envelope bytes, seal, and proof references; verify it with the authority signer.
8. Check signed issuance time, optional not-before, mandatory expiry, signature timestamps, and bounded clock skew.
9. Require authenticated current ticket status. Active continues; revoked returns revoked; missing / stale evidence is indeterminate; invalid evidence fails closed.
10. Resolve ticket-pinned authority context. Missing / incomplete / stale evidence is indeterminate; invalid or forked revision state is invalid.
11. When the ticket or caller requires profile eligibility, invoke the evaluator. Denied returns ineligible; unavailable or unresolved context returns indeterminate.
12. Return valid only when all required authenticity, time, status, authority-context, holder, and caller-eligibility gates pass.

## Security boundaries and deferred work

Phase 4 performs no network requests. Resolver interfaces are trust-bearing host assertions:

- The host must provision and authenticate the authority trust anchor.
- The host must verify roster / manifest signatures and key-transition chains before returning authenticated roster data.
- The host must authenticate ticket status / revocation evidence before returning active or revoked.
- The holder resolver and presenter fingerprint must identify the actual presenting holder through the host's authentication mechanism.
- The authority-context resolver must verify the append-only revision chain, including predecessor links and fork detection.
- The eligibility evaluator owns application-specific event / gate / venue / route semantics.
- The host must protect the local clock and configure an appropriate skew tolerance.

Phase 4 does not implement root-trust provisioning, signed manifest formats, authority key rotation / delegation / retirement / compromise, signed status-feed distribution, durable redemption, cross-scanner atomicity, operational CLI commands, or the complete adversarial release gate. Those remain Phase 6, Phase 5, and Phase 7 responsibilities.

## Acceptance evidence

The Phase 4 lifecycle E2E suite exercises real hybrid authority / issuer / staff signatures, successful consumer verification, canonical-claim tampering, not-before / expiry boundaries, active / revoked / stale / missing status evidence, bound-holder presenter identity, current authority context, denied caller eligibility, and forked context.

Before merge, run from the repository root using the declared Node.js runtime:

    npm run typecheck
    npm test -- --run test/e2e/ticket-lifecycle.test.ts
    npm test
    npm run build

The maintainer merged PR #22 and confirmed the full test suite passes. The commands above remain the recommended local validation sequence for future changes; this plan does not claim that the assistant executed them.