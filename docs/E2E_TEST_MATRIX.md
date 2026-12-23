# Lifecycle End-to-End Test Matrix

This document maps the existing regression suites to their lifecycle and security responsibilities. It records test coverage, not an independent security assessment or proof that every deployment adapter is safe.

## Lifecycle coverage

| Area | Positive coverage | Negative and boundary coverage |
| --- | --- | --- |
| Draft and profile validation | All six built-in profiles, UUIDv4 IDs, immutable snapshots, usage modes, and extensions | Invalid profile claims, expiry/not-before values, usage limits, critical fields, and malformed identifiers |
| Issuance authorization | MajikKey-backed authority and issuer proofs, authenticated roster fixtures, staff policy, and holder acceptance | Missing/unauthorized signers, stale roster, duplicate identities, consumed pending handles, and incomplete proof sets |
| Finalization | Exact algorithm policy, Majik Signature V2 envelope policy/seal, and authority finalization attestation | Invalid state, incomplete signatures, altered proof purpose/role, and envelope/attestation mismatch |
| Serialization | Deterministic V1 CBOR, JSON-text normalization, identity preservation, and fixed-byte vectors | Malformed, duplicate-key, trailing, non-deterministic, unsupported-version, and bounded-input cases in focused suites |
| Consumer verification | Canonical payload/digest rebuild, authority/issuer/staff/holder proofs, time, status, context, and eligibility | Tampered claims, invalid proofs, missing/stale trust, revoked status, invalid/forked context, and unavailable required context |
| Event isolation | Signed EventTicket event identity checked against scanner-provided target event | Different event is ineligible; absent required scanner event identity is indeterminate; ticket content cannot supply its own trusted target |
| Organizer trust isolation | Each independently provisioned organizer's ticket verifies within its own trust domain | A scanner without the other organizer's authority trust rejects the foreign ticket as untrusted |
| Cross-ticket substitution | Separate tickets are issued under distinct authorities and keys | Grafted ticket claims/ID or another ticket's proof bundle cannot be substituted while retaining a valid target proof set |
| Holder presentation | Bound-holder verification with an authenticated presenter fingerprint | A different authenticated holder fingerprint is ineligible; binding is to the key, not a physical device |
| Bearer-copy boundary | Same bearer ticket is verified by independent offline verifiers | Both stateless verifiers may validate a copied bearer ticket; this documents the absence of anti-copy/global offline uniqueness |
| Expiry | Validity at the signed boundary under an injected clock | Exact `expiresAt` is expired; extending signed expiry without replacing valid proofs is invalid |
| Redemption | Exact-ticket verification gating, atomic usage accounting, signed receipt creation, and retry behavior | Expired/mismatched verification, duplicate/exhausted usage, ID conflicts, and store failures |
| Durable ledger | Same-host concurrency, process reopen, persistence, receipt import, corruption checks, snapshot export/restore, and checkpoint validation | Corrupt state, stale/foreign locks, invalid receipt evidence, conflicting imports, and rollback/fork evidence |
| Authority trust lifecycle | Root-pinned trust bundles, signed manifests/rosters, key transitions, delegation, status/context chains, receipt reconciliation | Missing root/checkpoint, rollback, invalid signatures, unauthorized delegation, stale/forked revision chains, and conflicting receipt history |

## Test suite ownership

- `test/e2e/ticket-lifecycle.test.ts` covers the main issuance, finalization, consumer verification, and redemption lifecycle.
- `test/e2e/ticket-isolation.test.ts` covers independent organizer trust domains, scanner event context, cross-ticket payload/proof substitution, expiry tampering, holder binding, and bearer-copy limits.
- `test/cli/create-cli.test.ts` covers CLI service delegation, unverified inspection, verify/redeem separation, safe key-reference validation, redemption gating, unavailable multi-step operations, and machine-readable outcomes.
- `test/services/metadata-refresh.test.ts` covers explicit refresh success, authority-scoped origin checks, redirect revalidation, loops/limits, timeout/cancellation, strict JSON, response-size/content-type checks, reserved claim-key rejection, schema rejection, and original-snapshot fallback.
- `test/node/metadata-refresh-provider.test.ts` covers public-IP classification, mixed DNS answer rejection, the pinned lookup callback, bodyless fixed GET options, rejection of POST/PUT/PATCH/DELETE/HEAD/OPTIONS/CONNECT before DNS, peer-address mismatch, manual redirects, compression rejection, and response-size bounds. These tests mock the network stack; live DNS/TLS/socket integration remains a separate gate.
- Focused unit/service suites cover authority records, codecs, provider/resolver behavior, local redemption storage, receipt reconciliation, validation, and parser limits.

The two Phase 7 security PRs (#27 and #28) intentionally added overlapping adversarial coverage through the lifecycle and dedicated isolation suites. Keep the scenarios complementary: add new cases to the most appropriate existing suite rather than creating another parallel suite for the same behavior.

## Boundaries not established by these tests

1. **Real-world identity:** a holder fingerprint is only as trustworthy as the host's authentication of the presenter.
2. **Physical-device identity:** a holder key may be used on multiple devices or cloned; holder binding is not hardware attestation.
3. **Global offline single-use:** disconnected scanners with separate ledgers cannot coordinate a global count.
4. **Deployment trust:** tests use generated fixtures; production deployments must provision and protect roots, checkpoints, clocks, resolver stores, operator keys, and transport.
5. **Application semantics:** MajikTicket signs generic profile claims; a host evaluator must interpret gate, route, venue, queue, and event context correctly.
6. **Operational integrations:** the initial CLI operations, opt-in metadata-refresh service, and bundled Node pinned HTTPS provider are implemented. Live network/DNS/TLS/rebinding integration tests and non-Node custom providers remain Phase 7 deployment/release work.

## Running the suites

```sh
npm run typecheck
npm test
npm run build
```

For a focused Phase 7 regression run:

```sh
npm test -- --run test/e2e/ticket-lifecycle.test.ts test/e2e/ticket-isolation.test.ts
```
