# Lifecycle End-to-End Test Matrix

This matrix records the completed lifecycle coverage in test/e2e/ticket-lifecycle.test.ts and the focused suites that support it. It is a regression inventory for the implemented SDK surface, not a claim that every application-specific combination or deployment adapter has been exhaustively tested.

## Lifecycle scenarios covered

| Stage | Positive coverage | Negative / boundary coverage |
|---|---|---|
| Draft creation | All six built-in profiles; UUIDv4 ticket IDs; immutable snapshots; usage policies; extensions | Invalid expiry / not-before / usage / critical profile inputs |
| Issuance authorization | Real MajikKey-backed Ed25519 + ML-DSA-87 authority and issuer signatures; authenticated roster fixture; explicit staff signature | Missing proof, unauthorized signer, stale or consumed pending handle |
| Holder acceptance | Required and optional bound-holder acceptance; holder key resolves independently of authority roster | Missing presenter identity, wrong presenting fingerprint, invalid holder proof |
| Finalization | Exact algorithm set; Majik Signature V2 policy integrity; envelope seal; shared authority finalization-attestation transcript | Incomplete signature set and invalid finalization state |
| Serialization | Canonical V1 CBOR and JSON-text round trips while preserving claims and unverified parse state | Malformed, duplicate-key, trailing, non-deterministic, and unsupported-version inputs in focused suites |
| Cryptographic verification | Rebuild canonical payload digest; verify authority, issuer, staff, and holder records; verify envelope seal and authority attestation; exact role / algorithm policy | Signed claim mutation with original proofs, invalid / missing proof structure, untrusted resolver states |
| Time eligibility | Injected-clock not-before and exact expiry boundaries; bounded clock-skew policy | Ticket issued in future, before not-before, at / after expiry, and future-dated proof beyond tolerance |
| Offline status | Current active status accepted | Revoked, stale, missing, invalid, or unavailable status fails closed |
| Authority context / profile | Current authority-context snapshot and authorized caller profile context | Missing / incomplete / stale / invalid / forked context; denied gate / profile eligibility |
| Redemption | Valid same-ticket verification reaches the store; signed Majik Signature V2 receipt binds ticket digest, policy, validity, ordinal, verifier, and redemption identity | Expired or mismatched verification is blocked; duplicate, exhausted, collision, and store-error outcomes remain failures |
| Durable local ledger | Same-host concurrent allowance enforcement, exact retry after expiry, receipt persistence across reopen, snapshot export/restore, ordered receipt import, duplicate idempotency | Corrupt ledger, invalid receipt/ticket binding, conflicting redemption ID, and rollback against an external checkpoint fail closed |

## Existing focused suites

- test/domain/*: draft, metadata, profiles, policy, and immutable document behavior.
- test/services/issuance-snapshot.test.ts: frozen payload bytes / digests and role / purpose transcript separation.
- test/services/issuance-coordinator.test.ts: holder acceptance, all-of and K-of-N staff policies, trust / roster rejection, stale pending handles, hybrid signatures, sealing, and attestation.
- test/adapters/majik-key-signing-provider.test.ts: key-provider identity resolution, key state, and signing constraints.
- test/protocol/v1/* and test/cbor/*: canonical CBOR / JSON mappings, digest vectors, strict parsing, and portable conformance.
- test/services/redeemer.test.ts: verification gating, digest binding, attempt stability, and typed redemption-store result handling.
- test/adapters/file-redemption-store.test.ts: concurrent local allowance enforcement, exact retries, persistence/reopen, signed receipt import/export, corruption, lock recovery, and checkpointed restore.
- test/validation/*: hostile object and untrusted-input validation.

## Explicit implementation boundaries — not claimed as completed by these tests

1. **Authority root and key lifecycle (Phase 6).** The E2E roster and trust resolver are deterministic fixtures. A production host must implement root trust, authenticate roster / manifest signatures and transitions, and define delegation, retirement, compromise, and key revocation policy. The SDK treats an authenticated roster result as a host assertion and recomputes its normalized digest.
2. **Status authentication and distribution.** The verifier enforces status freshness and result mapping. Production hosts must authenticate status / revocation records and provision updates; the SDK does not define a signed status-feed format or network synchronization protocol.
3. **Cross-host redemption (Phase 6).** Phase 5 includes a Node.js same-host local filesystem adapter with atomic usage accounting and signed receipts. It does not provide multi-host locking, network-share guarantees, offline global single-use, pre-allocated quotas, or multi-ledger merge. Those remain Phase 6.
4. **Authority-context and application adapters.** The test fixture covers resolver result mapping and eligibility outcomes. Production hosts must authenticate revision chains and implement event / gate / venue / route semantics.
5. **CLI and app-specific adapters (Phase 7).** Operational CLI handlers, external storage, scanner hardware, synchronization services, and application workflows remain their own integration suites.

## Running the suite

    npm run typecheck
    npm test -- --run test/e2e/ticket-lifecycle.test.ts
    npm test
    npm run build

The E2E tests use generated in-memory MajikKey fixtures and never serialize mnemonic or private-key material into ticket documents. Maintainers should run the commands above in the declared Node.js runtime before merge.