# Phase 7 — CLI, Integrations, and Adversarial Hardening

**Status:** In progress. Batch 1 adds event, holder, payload-substitution, and expiry-boundary regression coverage. Operational CLI and metadata-refresh work remain open.

## 1. Goal

Operationalize the shared MajikTicket API and validate it against realistic ticket misuse without overstating the guarantees of bearer tickets, holder binding, or disconnected offline scanners.

## 2. Batch 1 — Ticket security boundaries

The lifecycle E2E suite covers these cases:

- **Stolen bound-holder ticket:** a ticket requiring holder acceptance is verified only when the presentation context contains the independently authenticated holder fingerprint. A different presenter is ineligible.
- **Bearer-copy limitation:** bearer tickets do not authenticate a presenter or a device. Two independent stateless verifiers can both cryptographically validate a copied bearer ticket. Replay prevention belongs to the redemption store, and disconnected stores do not provide global single-use enforcement.
- **Event isolation:** the EventTicket `eventId` is part of the canonical signed payload. The host `TicketEligibilityEvaluator` must compare it with an independently selected target event. The generic SDK deliberately does not invent the current event for a scanner.
- **Cross-owner payload substitution:** two tickets are issued under distinct authority identities and distinct signing keys. Replacing one ticket's signed event claims with claims from the other ticket, while retaining the target proof bundle, must fail cryptographic verification.
- **Expiry tampering:** increasing the signed `expiresAt` without replacing all valid signatures and attestations must fail verification. The authentic ticket becomes expired at the exact signed boundary.

These tests verify the core SDK boundary and host-adapter contract. They are not a claim of anti-screenshot protection, device binding, real-world identity proof, or global offline coordination.

## 3. Remaining Phase 7 work

- Implement operational `mjktix` commands by calling the same public factory, issuer, verifier, redeemer, and trust services used by the TypeScript API.
- Define safe local key-handle / provider selection. The CLI must never accept private-key bytes, seeds, mnemonics, or recovery phrases as arguments.
- Add structured JSON output, stable exit codes, trust-bundle import/inspection, ledger diagnostics, and explicit unverified-inspection labeling.
- Implement opt-in metadata refresh through a host-provided or Node-specific provider with exact HTTPS-origin checks, redirect restrictions, destination-address validation, bounded timeout, content type, and response size. Refresh must remain separate from parse, verify, and redeem.
- Preserve cached local display metadata when refresh fails; refreshed display data must not override signed claims or eligibility.
- Add fuzzing and malformed-CBOR adversarial suites, plus remaining signer-substitution, algorithm-downgrade, replay, and stale-revocation scenarios.
- Complete profile-specific event, queue, boarding, reservation, and claim coverage.
- Review dependencies, package contents, executable aliases, the declared Node.js runtime, and public exports.
- Review threat-model assumptions and publish operational security guidance.

## 4. Security invariants

- The signed EventTicket `eventId` cannot be changed without invalidating the ticket proof bundle.
- Event-specific admission requires a trusted host comparison between that signed ID and the event currently being served.
- Bound-holder presentation requires an authenticated presenter identity. The key may be available on more than one device; the protocol does not identify a physical device.
- Bearer tickets are copyable. Durable redemption only limits replay within the store's coordination scope.
- `expiresAt` is immutable signed business validity. A schedule/context update cannot extend it; issue a replacement ticket when the entitlement must be extended.

## 5. Exit criteria

Phase 7 is not complete until the remaining CLI, safe provider selection, metadata-refresh, fuzzing, profile, compatibility, and operational-documentation work above is implemented and reviewed. Run the maintainer gates before merge:

```powershell
npm run typecheck
npm test
npm run build
```

No CI/workflow changes are included in this batch.
