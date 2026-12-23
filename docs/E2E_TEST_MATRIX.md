# Lifecycle End-to-End Test Matrix

This matrix records the lifecycle coverage in test/e2e/ticket-lifecycle.test.ts, the Phase 7 adversarial suite in test/e2e/ticket-isolation.test.ts, and the focused suites that support them. It is a regression inventory for the implemented SDK surface, not a claim that every application-specific combination or deployment adapter has been exhaustively tested.

## Lifecycle scenarios covered

| Stage | Positive coverage | Negative / boundary coverage |
|---|---|---|
| Draft creation | All six built-in profiles; UUIDv4 ticket IDs; immutable snapshots; usage policies; extensions | Invalid expiry / not-before / usage / critical profile inputs |
| Issuance authorization | Real MajikKey-backed Ed25519 + ML-DSA-87 authority and issuer signatures; authenticated roster fixture; explicit staff signature | Missing proof, unauthorized signer, stale or consumed pending handle |
| Holder acceptance | Required and optional bound-holder acceptance; holder key resolves independently of authority roster | Missing presenter identity, wrong presenting fingerprint, invalid holder proof |
| Finalization | Exact algorithm set; Majik Signature V2 policy integrity; envelope seal; shared authority finalization-attestation transcript | Incomplete signature set and invalid finalization state |
| Serialization | Canonical V1 CBOR and JSON-text round trips while preserving claims and unverified parse state | Malformed, duplicate-key, trailing, non-deterministic, and unsupported-version inputs in focused suites |
| Cryptographic verification | Rebuild canonical payload digest; verify authority, issuer, staff, and holder records; verify envelope seal and authority attestation; exact role / algorithm policy | Signed claim mutation with original proofs, invalid / missing proof structure, untrusted resolver states |
| Time eligibility | Injected-clock not-before and exact expiry boundaries; bounded clock-skew policy | Ticket issued in future, before not-before, at / after expiry, future-dated proof beyond tolerance, and attempted signed-expiry extension |
| Event isolation | Signed `eventId` is compared with the independently supplied target event by the host eligibility evaluator | A ticket for event A is rejected at event B, including when both events share an authority |
| Cross-owner payload substitution | Two tickets are issued under distinct authority identities and distinct authority / issuer keys | Valid event claims from one organizer are injected into another organizer's ticket while retaining the target ticket's proofs; signature verification rejects the result |
| Holder theft and bearer-copy boundary | Bound-holder acceptance plus independently authenticated presenter fingerprint | Wrong presenter is rejected; bearer copies remain copyable and are explicitly not claimed to be device-bound |
| Offline status | Current active status accepted | Revoked, stale, missing, invalid, or unavailable status fails closed |
| Authority context / profile | Current authority-context snapshot and authorized caller profile context | Missing / incomplete / stale / invalid / forked context; denied gate / profile eligibility |
| Event-owner isolation | Two independent organizers issue tickets that verify within their own trust domains | A scanner without foreign authority trust rejects the other organizer's ticket as untrusted |
| Event-only presentation | Signed event-entry `eventId` matches the scanner's independently configured event | Same-authority ticket presented at another event is ineligible; missing scanner event context is indeterminate |
| Payload and proof substitution | Two valid tickets from different organizers provide realistic source payloads and proof bundles | Cross-ticket ticket ID/profileData grafting fails canonical signature verification; foreign proof bundle fails signer/policy validation |
| Holder/device presentation | Holder-bound ticket verifies with the authenticated holder/device key fingerprint | A different authenticated presenter/device fingerprint is ineligible |
| Bearer-copy boundary | The same bearer ticket is checked by two independent offline verifiers | Both may verify successfully; the test records that cryptographic verification is not anti-copy or global redemption enforcement |
| Expiry tampering | Ticket verifies before its signed expiry | Exact signed expiry returns expired; extending `expiresAt` without new proofs returns invalid |
| Redemption | Valid same-ticket verification reaches the store; signed Majik Signature V2 receipt binds ticket digest, policy, validity, ordinal, verifier, and redemption identity | Expired or mismatched verification is blocked; duplicate, exhausted, collision, and store-error outcomes remain failures |
| Durable local ledger | Same-host concurrent allowance enforcement, exact retry after expiry, receipt persistence across reopen, snapshot export/restore, ordered receipt import, duplicate idempotency | Corrupt ledger, invalid receipt/ticket binding, conflicting redemption ID, and rollback against an external checkpoint fail closed |

## Existing focused suites

- test/domain/*: draft, metadata, profiles, policy, and immutable document behavior.
- test/e2e/ticket-isolation.test.ts: independent organizer trust domains, scanner eventId enforcement, cross-ticket payload/proof substitution, expiry tampering, holder/device binding, and bearer-copy limits.
- test/services/issuance-snapshot.test.ts: frozen payload bytes / digests and role / purpose transcript separation.
- test/services/issuance-coordinator.test.ts: holder acceptance, all-of and K-of-N staff policies, trust / roster rejection, stale pending handles, hybrid signatures, sealing, and attestation.
- test/adapters/majik-key-signing-provider.test.ts: key-provider identity resolution, key state, and signing constraints.
- test/protocol/v1/* and test/cbor/*: canonical CBOR / JSON mappings, digest vectors, strict parsing, and portable conformance.
- test/services/redeemer.test.ts: verification gating, digest binding, attempt stability, and typed redemption-store result handling.
- test/adapters/file-redemption-store.test.ts: concurrent local allowance enforcement, exact retries, persistence/reopen, signed receipt import/export, corruption, lock recovery, and checkpointed restore.
- test/validation/*: hostile object and untrusted-input validation.

## Explicit implementation boundaries — not claimed as completed by these tests

1. **Authority root and key lifecycle (Phase 6).** The core authority-record and trust lifecycle implementation was delivered in merged PR #26. Deployments must still provision root anchors and checkpoints independently, protect key backup, and use authenticated adapters; the E2E fixture remains deterministic and is not a production key-management service.
2. **Status authentication and distribution.** Phase 6 defines signed status records and local trust-bundle validation. Production hosts still provision updates and choose a trusted distribution mechanism; this package does not add a built-in network service.
3. **Cross-host redemption.** Phase 5 provides same-host atomic storage; Phase 6 provides receipt reconciliation and a transport-neutral synchronization service. Neither creates a global single-use guarantee across disconnected scanners or supplies a concrete authenticated LAN/cloud transport.
4. **Authority-context and application adapters.** Phase 6 validates signed authority-context revision chains. Production hosts must implement profile semantics; in particular, event-entry verifiers must compare signed `eventId` with the independently selected event in `TicketEligibilityEvaluator`.
5. **CLI and app-specific adapters (Phase 7).** Operational CLI handlers, external storage, scanner hardware, synchronization services, and application workflows remain their own integration suites.

## Running the suite

    npm run typecheck
    npm test -- --run test/e2e/ticket-lifecycle.test.ts
    npm test -- --run test/e2e/ticket-isolation.test.ts
    npm test
    npm run build

The E2E tests use generated in-memory MajikKey fixtures and never serialize mnemonic or private-key material into ticket documents. Event-specific matching is intentionally supplied by a host `TicketEligibilityEvaluator`; MajikTicket signs the event ID but does not infer which event a scanner is currently serving. Maintainers should run the commands above in the declared Node.js runtime before merge.