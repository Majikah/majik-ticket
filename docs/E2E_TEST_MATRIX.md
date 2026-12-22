# Lifecycle End-to-End Test Matrix

This matrix records the lifecycle coverage in `test/e2e/ticket-lifecycle.test.ts` and the focused suites that support it. It is a regression inventory for the SDK's implemented surface, not a claim that every application-specific combination has been exhaustively enumerated.

## Lifecycle scenarios covered

| Stage | Positive coverage | Negative / boundary coverage |
|---|---|---|
| Draft creation | All six built-in profiles; generated UUIDv4 ticket IDs; immutable snapshots; bearer and non-transferable defaults; extensions | Expiry at/before creation; invalid `notBefore`; zero limited-redemption allowance; unknown critical profile |
| Usage policy | `single`, `limited`, and `unlimited` draft policies; limited usage is forwarded unchanged to the redemption-store port | Invalid limited allowance |
| Issuance authorization | Real MajikKey-backed Ed25519 + ML-DSA-87 authority and issuer signatures; authenticated roster fixture; explicit staff signature | Missing required staff proof; unauthorized signer; stale/consumed pending handle |
| Finalization | Required proofs collected; exact algorithm set; Majik Signature V2 policy integrity; envelope seal; authority finalization attestation; bearer ticket has no holder-acceptance proof | Finalization blocked while staff proof is missing |
| Expiration during issuance | Signature collection and finalization succeed immediately before `expiresAt`; signature records and finalization attestation are bound to ticket `expiresAt` | New issuance, further signature collection, and finalization rejected at `now >= expiresAt` |
| Serialization | Finalized ticket round-trips through canonical V1 CBOR and JSON text while retaining its ticket ID and claims | Existing wire/CBOR suites cover malformed, duplicate-key, trailing, non-deterministic, and unsupported-version inputs |
| Parse trust state | Parsed ticket is projected into its built-in profile class and remains `unverified` | Parsing alone is never treated as successful cryptographic verification |
| Verification façade | Injected verifier receives the document and caller context; typed `expired` outcomes are forwarded | An unconfigured verifier fails explicitly instead of reporting success |
| Redemption | Valid same-ticket verification reaches the store with the signed usage policy and an injected redemption ID | Expired or mismatched verification is blocked before store access; duplicate, exhausted, and store-error outcomes remain failures |

## Existing focused suites

The lifecycle suite complements rather than replaces these unit suites:

- `test/domain/*`: draft, metadata, profiles, policy, and immutable document behavior.
- `test/services/issuance-snapshot.test.ts`: frozen payload bytes/digests and role/purpose transcript separation.
- `test/services/issuance-coordinator.test.ts`: holder acceptance, all-of and K-of-N staff policies, trust/roster rejection, stale pending handles, hybrid signatures, sealing, and attestation.
- `test/adapters/majik-key-signing-provider.test.ts`: key-provider identity resolution, key state, and signing constraints.
- `test/protocol/v1/*` and `test/cbor/*`: canonical CBOR/JSON mappings, digest vectors, strict parsing, and portable conformance.
- `test/services/redeemer.test.ts`: verification gating and basic redemption-store result handling.
- `test/validation/*`: hostile object and untrusted-input validation.

## Explicit implementation boundaries — not claimed as completed by these tests

1. **Consumer-side cryptographic verification (Phase 4).** `MajikTicketVerifier` is an injected port façade. The E2E suite checks delegation and typed outcomes; it does not claim the SDK itself verifies a parsed ticket's full cryptographic proof bundle or evaluates current not-before, expiry, revocation, and profile-context eligibility.
2. **Durable redemption (Phase 5).** `MajikTicketRedeemer` delegates atomic check-and-consume to `RedemptionStore`. A test double proves request mapping and failure gating, not database transactionality, concurrent scanner safety, global single-use, or crash recovery.
3. **Authority lifecycle (Phase 6).** The E2E signer roster is a deterministic authenticated test fixture. The host must implement and verify its own trust anchor, roster/manifest signatures, key transitions, delegation, retirement, compromise, and revocation.
4. **Context updates and metadata refresh.** Event schedule amendment chains, ticket amendments/replacement, authenticated status updates, network metadata refresh, redirect/origin policy, and refresh fallback need their own implementation-specific suites.
5. **Application-specific adapters.** CLI handlers, external storage/database implementations, scanner hardware, synchronization services, and application workflows must be tested by their owning integrations.

## Running the suite

```powershell
npm run typecheck
npm test -- --run test/e2e/ticket-lifecycle.test.ts
npm test
npm run build
```

The E2E tests use generated in-memory MajikKey fixtures and never serialize mnemonic or private-key material into ticket documents.
