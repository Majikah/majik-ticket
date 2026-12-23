# Phase 7 — CLI, Integrations, and Adversarial Hardening

**Status:** In progress. Batch 1 security-boundary tests were merged in [PR #27](https://github.com/Majikah/majik-ticket/pull/27) and [PR #28](https://github.com/Majikah/majik-ticket/pull/28). The initial SDK-backed CLI workflows and package smoke-test gate were merged in [PR #30](https://github.com/Majikah/majik-ticket/pull/30). The explicit metadata-refresh service and Node-only pinned HTTPS GET transport were merged in [PR #31](https://github.com/Majikah/majik-ticket/pull/31). Live DNS/TLS/rebinding integration, production provider configuration, persistent multi-step issuance, ledger/trust CLI operations, remaining adversarial/profile coverage, and release hardening remain open.

## 1. Goal

Operationalize the shared MajikTicket API, validate realistic misuse, and complete the integration and security gates required before a stable release. Every operational workflow must call the same library services as the TypeScript API.

## 2. Batch 1 — merged security-boundary coverage

The lifecycle and isolation suites cover independent organizer trust domains, scanner-supplied event identity, missing scanner context as indeterminate, cross-ticket claim/proof substitution, authenticated holder-key mismatch, exact expiry, expiry tampering, and the bearer-copy limitation.

See the [automated regression coverage map](../CHECKLIST.md#automated-regression-coverage-map) for suite ownership and current test coverage.

## 3. Batch 2 — initial CLI service workflows and package gate

The CLI is a Node.js presentation adapter over the existing `MajikTicket` facade. It does not implement a second signing, verification, or redemption stack.

Implemented workflows:

- **Draft validation:** strict JSON input and `MajikTicket.createDraft()` validation.
- **Single-invocation issuance:** create a draft, call the configured issuer, finalize when every mandatory proof is already available to the configured provider, serialize, and exclusively create the output file.
- **Inspection:** parse CBOR or strict JSON and explicitly return `trustState: "unverified"` and `verificationStatus: "not_performed"`.
- **Verification:** call `MajikTicket.verifier.verify()` using the host provider's authenticated scanner/event/holder context.
- **Redemption:** re-verify first, require a valid result and configured redeemer/scanner identity, persist or reuse a stable attempt file, then call `MajikTicket.redeemer.redeem()`.
- **Host-provider contract:** load a local ESM module from `MAJIK_TICKET_CLI_PROVIDER`. It resolves opaque key references through a local protected key provider and supplies independently authenticated verification context.
- **Safe key-reference syntax:** CLI key options accept opaque `provider:handle` references only; raw private keys, seeds, mnemonics, recovery phrases, and passphrases are not command arguments.
- **Output contract:** a versioned `MJKTIX-CLI-RESULT` JSON envelope and stable exit codes 0–3.
- **Package verification:** `npm run test:package` builds and checks declared export targets, Node engine floor, binary alias mapping, and CLI shebang. `prepublishOnly` invokes typecheck, Vitest, and this package check.

The package still requires deployment-owned provider configuration. The code does not provision actual authority roots or scanner context for an operator.

### Explicit CLI limitations

- `PendingTicket` handles are process-local, private-WeakMap-backed, and one-use. They are not written to disk. `cosign` and `finalize` therefore return an explicit unavailable result until a secure persistent pending-issuance contract is designed.
- Ledger and authority-trust import/export/diagnostic commands remain registered extension points, not implemented core workflows.
- The package smoke test validates the runtime on which it is executed against the declared engine floor and checks built exports; maintainers must run it on Node.js 22.12.0 and any additional runtime they intend to claim before release.

## 4. Batch 3 — explicit metadata refresh service

The SDK exports `MajikTicketMetadataRefreshService` for explicit refresh and `NodeMetadataRefreshProvider` through the Node-only `majik-ticket/node` entry. The service calls the authority-trust resolver with the ticket's exact `authorityId` for the initial URL and every redirect, requires HTTPS, bounds redirects/deadline/response size, parses strict JSON, rejects claim-shaped response keys, and validates the result through `withMetadata()`. Any failure returns the original document unchanged. Parsing, serialization, verification, and redemption never invoke refresh automatically.

The bundled Node provider sends a bodyless GET only to HTTPS port 443, rejects queries and unsafe URL components, resolves all DNS answers, rejects the full host if any answer is not public, pins the selected public address in the socket lookup, verifies the TLS certificate/hostname and connected peer, uses an isolated no-proxy Agent, refuses compressed responses, enforces a streamed byte ceiling, and returns redirects without following them. A custom provider for another runtime is trusted application code and must implement equivalent controls; the interface is not a sandbox.

## 5. Remaining Phase 7 work

### Deployment provider and remaining CLI operations

- Supply and review production host-provider modules for local key resolution, trust/root provisioning, status/context resolvers, authenticated event and holder presentation context, receipt signing, durable store, and scanner identity.
- Design and implement secure persistent pending issuance before enabling cross-process `cosign`/`finalize`.
- Implement authority-trust and redemption-ledger import/export, inspection, and diagnostics.

### Metadata refresh

- Add live HTTPS/DNS integration tests for actual DNS pinning and rebinding resistance, TLS hostname/certificate validation, connected-peer checks, environment-proxy bypass, cancellation, redirect boundaries, and streamed response limits.
- Keep allowlisted origins dedicated to safe read-only JSON metadata; the current authority manifest allowlist is origin-scoped, not path-scoped.
- Keep refresh separate from parse, verify, and redeem. Refreshed display data must never change signed claims or authorization decisions.

### Security and integration hardening

- Add malformed-CBOR and hostile-object fuzzing with bounded resource use.
- Complete remaining signer-substitution, algorithm-downgrade, manipulated-clock, replay, stale-revocation, fork/rollback, and metadata-refresh adversarial cases.
- Expand lifecycle tests across event, queue, boarding, reservation, claim, and access profiles.
- Review dependency health, package contents, exports, the declared runtime minimum, and any additional runtime compatibility claims.
- Publish operational guidance for root provisioning, key backup/recovery, checkpoint protection, authenticated transport, and retention.

## 6. Security invariants

- A signed `eventId` does not identify the event a scanner is currently serving. The scanner supplies an expected event from trusted configuration.
- Required but unavailable event, holder, trust, status, or authority-context evidence is indeterminate and blocks admission.
- Bound-holder binding is to an authenticated holder key, not a physical device.
- Bearer ticket bytes remain copyable. Global single-use across disconnected independent ledgers is not promised.
- `expiresAt` is immutable signed business validity. An authority-context update cannot extend it; V1 uses replacement tickets when a longer entitlement is required.
- No ticket-embedded public key, unsigned metadata URL, or caller-controlled context may establish its own trust.

## 7. Exit criteria

Phase 7 is complete when production provider integrations and required CLI operations are implemented, metadata refresh has the required network safeguards, adversarial and profile coverage is complete, packaging/runtime behavior is reviewed, operational guidance is published, and all maintainer validation gates pass.

Phase 7 completion is not a security certification. Phase 8 separately freezes protocol/API compatibility, completes conformance and interoperability review, and publishes a stable release.
