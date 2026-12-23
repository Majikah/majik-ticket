# Phase 7 — CLI, Integrations, and Adversarial Hardening

**Status:** In progress. Phase 7 Batch 1 was merged in PRs [#27](https://github.com/Majikah/majik-ticket/pull/27) and [#28](https://github.com/Majikah/majik-ticket/pull/28) on December 23, 2026. The merged work adds regression coverage and clarifies the security boundaries below; it does not complete the CLI, metadata-refresh integration, or release hardening.

## 1. Goal

Operationalize the shared MajikTicket API, validate realistic misuse, and complete the integration and security gates required before a stable release. Every operational workflow must call the same library services as the TypeScript API.

## 2. Batch 1 — merged security-boundary coverage

The lifecycle and isolation suites cover these cases:

- **Independent organizer trust:** two authorities issue tickets with separate identities and signing keys. Each ticket verifies in its own provisioned trust domain; a scanner that does not trust the foreign authority rejects it as untrusted.
- **Event-only presentation:** the signed EventTicket `eventId` is compared with an expected event ID supplied by the scanner's independently configured context. A ticket for Event A is ineligible at Event B, even when the organizer is trusted.
- **Missing scanner context:** when the expected event identity is unavailable, the result is indeterminate. The scanner must not derive its target event from the presented ticket.
- **Cross-ticket injection:** transplanting another ticket's ID/claims while retaining the original proofs fails canonical-payload verification; substituting a foreign proof bundle fails signer/policy validation.
- **Bound-holder theft:** a ticket bound to one holder key is ineligible when a different authenticated presenter fingerprint is supplied. The same holder key may be used on another device; this is not physical-device binding.
- **Bearer-copy limitation:** independent stateless offline verifiers may both cryptographically validate the same copied bearer ticket. Anti-replay requires stateful redemption within a defined coordination scope.
- **Expiry tampering:** extending signed `expiresAt` without new valid proofs fails verification; the authentic ticket is expired at the exact exclusive boundary.

See [E2E test matrix](E2E_TEST_MATRIX.md) for suite ownership and the full coverage map.

## 3. Remaining Phase 7 work

### CLI operations

- Implement the documented `mjktix` commands through the shared factory, issuer, verifier, redeemer, authority-trust service, and receipt-sync service.
- Define safe local key-handle/provider selection. Never accept private-key bytes, seeds, mnemonics, or recovery phrases as command arguments.
- Implement structured JSON output, stable exit codes, meaningful diagnostics, and correct output-file behavior.
- Add trust-bundle and redemption-ledger import/export and inspection workflows.
- Ensure inspect output distinguishes parsed/unverified claims from cryptographically verified results.

### Metadata refresh

- Implement opt-in metadata refresh through an injected provider.
- Enforce independently trusted origins, HTTPS, redirect checks, DNS/IP destination validation, timeouts, response-size limits, content-type checks, and strict schema validation.
- Preserve the local metadata snapshot when refresh is absent, unavailable, untrusted, malformed, or over limit.
- Keep refresh separate from parse, verify, and redeem. Refreshed display data must never change signed claims or authorization decisions.

### Security and integration hardening

- Add malformed-CBOR and hostile-object fuzzing with bounded resource use.
- Complete remaining signer-substitution, algorithm-downgrade, manipulated-clock, replay, stale-revocation, fork/rollback, and metadata-refresh adversarial cases.
- Expand lifecycle tests across event, queue, boarding, reservation, claim, and access profiles.
- Review dependency health, package contents, exports, runtime compatibility, and release configuration.
- Publish operational guidance for root provisioning, key backup/recovery, checkpoint protection, authenticated transport, and retention.

## 4. Security invariants

- A signed `eventId` does not identify the event a scanner is currently serving. The scanner supplies an expected event from trusted configuration.
- Required but unavailable event, holder, trust, status, or authority-context evidence is indeterminate and blocks admission.
- Bound-holder binding is to an authenticated holder key, not a physical device.
- Bearer ticket bytes remain copyable. Global single-use across disconnected independent ledgers is not promised.
- `expiresAt` is immutable signed business validity. An authority-context update cannot extend it; V1 uses replacement tickets when a longer entitlement is required.
- No ticket-embedded public key, unsigned metadata URL, or caller-controlled context may establish its own trust.

## 5. Exit criteria

Phase 7 is complete when operational CLI handlers and safe provider selection are implemented, metadata refresh has the required network safeguards, adversarial and profile coverage is complete, packaging/runtime behavior is reviewed, the threat model and operational guidance are updated, and all maintainer validation gates pass.

Phase 7 completion is not a security certification. Phase 8 separately freezes protocol/API compatibility, completes conformance and interoperability review, and publishes a stable release.
