# Phase 7 — CLI, Integrations, and Adversarial Hardening

**Status:** In progress. Batch 1 introduces focused event-owner, event-ID, payload-substitution, expiry, and holder-presentation E2E coverage in PR #27. Maintainer typecheck, test, and build validation remains outstanding for this batch.

## 1. Goal

Operationalize the shared MajikTicket services through the Commander CLI and close application-integration and security-hardening gaps without moving cryptographic, verification, or redemption logic into the presentation layer.

## 2. Batch 1 — Event and holder isolation

Batch 1 adds `test/e2e/ticket-isolation.test.ts` with two independently provisioned organizer authorities, issuer keys, holder keys, and signed EventTicket documents.

- Each organizer's ticket verifies only under its independently provisioned authority trust.
- The scanner compares the ticket's signed `profileData.eventId` with an expected event ID supplied from authenticated local configuration. A different event is ineligible even when the event owner is trusted.
- A second organizer's ticket ID and valid event profile payload cannot be grafted onto the first organizer's ticket while retaining the first ticket's proofs.
- One organizer's proof bundle cannot be grafted onto another organizer's ticket and satisfy its signer/policy structure.
- `expiresAt` is tested as an immutable signed boundary. Changing it to a later value without new signatures does not revive an expired ticket.
- A holder-bound ticket rejects a different authenticated presenter/device public-key fingerprint.
- A bearer-copy boundary test intentionally demonstrates that two independent offline verifiers can both verify the copied bearer bytes. This is not a false-positive test: it records the protocol limitation and prevents anti-copy claims.

## 3. Security semantics and integration responsibilities

An event ID inside the signed ticket identifies the event authorized by the ticket issuer. It does not identify the event currently being scanned. The scanner must supply an expected event ID from its independently provisioned event configuration, and its `TicketEligibilityEvaluator` must compare that value with the signed ticket claim. If that context cannot be established, the scanner must fail closed.

Holder binding prevents presentation by a different key only when the host authenticates the presenter fingerprint. A deployment may bind to a device key, but this is not resistant to private-key theft or cloning. Bearer tickets are inherently copyable. Cryptographic verification alone cannot detect the same copied bytes on isolated devices; single-use enforcement requires a shared/appropriately coordinated redemption store or subsequent receipt synchronization.

The signed canonical payload, purpose-bound signer transcripts, Majik Signature V2 envelope seal, and authority finalization attestation detect claim/proof substitution. Extending `expiresAt` requires a new ticket issuance with valid authority and issuer proofs; V1 event-context updates cannot extend it.

## 4. Remaining Phase 7 batches

- Implement operational CLI handlers through the existing shared factory, issuer, verifier, redeemer, trust service, and ledger services.
- Add safe Majik Key handle / provider selection; never accept private-key bytes, mnemonics, seeds, or passphrases in command-line arguments.
- Add structured JSON output, stable exit behavior, local trust/ledger diagnostics, and import/export workflows.
- Implement opt-in metadata refresh with exact-origin authorization plus redirect, DNS/IP destination, timeout, content-type, and response-size restrictions. Keep refresh outside parse, verify, and redeem.
- Add fuzzing and malformed-CBOR/resource-bound suites, remaining signer-substitution/downgrade/manipulated-clock/replay/stale-revocation cases, and broad profile lifecycle tests.
- Review packaging, supported runtime compatibility, dependency risk, and security automation permissions.
- Update threat-model and host-integration guidance as the remaining CLI and provider work is completed.

## 5. Validation

Run the declared maintainer checks from the repository root:

```powershell
npm run typecheck
npm test -- --run test/e2e/ticket-isolation.test.ts
npm test
npm run build
```

Phase 7 exits only after the CLI and integrations share the same tested service behavior and the remaining adversarial/security release gates are reviewed. No network adapter, scanner hardware, or global offline redemption guarantee is implied by the core SDK.
