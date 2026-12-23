# AGENTS.md — Repository-Wide Instructions

These instructions apply to the **entire MajikTicket repository**. Read this file before inspecting, editing, testing, documenting, or releasing code. Check for a more specific nested `AGENTS.md` before working in a subdirectory; a nested file may add constraints for that area.

This repository is the `@majikah/majik-ticket` protocol and TypeScript SDK; its first major package release is `1.0.0`. It is not the MajikEvent event-domain SDK. Do not add MajikEvent-specific domain models to this repository and do not make MajikTicket depend on MajikEvent.

## 1. Read the project documentation first

Before a non-trivial change, read the relevant sections of:

1. `README.md` — public purpose, package surface and security boundaries.
2. `MJKTIX_SPEC.md` — normative wire format and protocol rules.
3. `API_REFERENCE.md` — public TypeScript API and composition model.
4. `INSTALLATION_GUIDE.md` — supported setup and integration patterns.
5. `CLI_README.md` — CLI behavior and host-provider contract when changing CLI code.
6. `SECURITY.md` — trust, signing, verification and redemption responsibilities.
7. `MAJIK_EVENT_README.md` — how event-domain consumers such as MajikEvent are expected to compose this SDK.
8. `CONTRIBUTING.md` — local validation and pull-request expectations.

The TypeScript declarations and tests are the implementation source of truth. Documentation examples never override the actual public exports or normative specification.

## 2. Repository identity and architectural boundaries

MajikTicket is a portable ticket protocol and SDK. It provides ticket document creation, protocol parsing/serialization, signing orchestration, verification, authority records, signer trust contracts, and redemption contracts.

### Dependency direction

- MajikTicket may depend on MajikKey and Majik Signature.
- MajikTicket must never import MajikEvent.
- Do not introduce MajikEvent runtime dependencies, type-only imports, package references, generated source, code generation, or build-time dependencies.
- Event-domain rules belong in a consumer such as MajikEvent. MajikTicket exposes generic ports so a domain SDK can provide those rules without a reverse dependency.
- Use MajikTicket's public API from `src/index.ts` and the documented package subpaths. Do not copy or fork a consumer's event model into the protocol core.

### Runtime boundaries

- Keep the portable core free from Node.js-only imports, filesystem access, process APIs, or platform assumptions.
- Put Node-specific facilities behind the `@majikah/majik-ticket/node` subpath and its adapters.
- Keep CLI code behind `@majikah/majik-ticket/cli`.
- Do not import Node adapters from the portable core or browser-facing root modules.
- A new platform-specific capability must have an explicit package export and a test proving that portable imports remain safe.

### Existing domain boundaries

- The ticket protocol owns ticket IDs, authority IDs, issuer IDs, signer IDs, authority key IDs, profile descriptors, signed claims, proof bundles, validity and usage policy.
- The application owns users, payments, booking/order state, event inventory, attendee identity, UI, ticket delivery, scanner configuration and network services.
- MajikTicket does not become a payment processor, ticket marketplace, identity provider, certificate authority, hosted trust service, trusted clock, online meeting provider or global synchronization service.

## 3. Protocol compatibility is a security boundary

The currently implemented protocol is **MJKTIX V1**. Do not casually change its wire representation, canonical CBOR encoding, signed payload, digest scope, signature purpose, proof semantics, parser limits, or protocol dispatch.

Before changing any protocol-visible behavior:

1. Read the relevant section of `MJKTIX_SPEC.md`.
2. Identify whether the change is wire-compatible, parser-hardening-only, API-only, or a protocol change.
3. Update the normative specification and conformance tests when the wire or validation contract changes.
4. Preserve exact format/protocol/container dispatch. Do not add parser fallback that guesses another protocol after a failure.
5. Preserve strict and bounded parsing. Never silently accept duplicate JSON keys, non-canonical encodings, unexpected fields, or oversized input.
6. Require an explicit compatibility decision for old documents and old public APIs.
7. Document versioning and migration behavior before implementation.

A protocol change must be reviewed as a compatibility and security change, not as a routine refactor. Do not increment protocol or profile versions merely to label an internal cleanup. Conversely, do not change canonical V1 semantics without a reviewed protocol-version strategy.

## 4. Core security invariants

These invariants must remain true across code, tests, examples and documentation.

### Parsing, verification, eligibility and redemption are distinct

- Parsing creates an unverified document model. It does not authenticate signatures, authority trust, current status, holder identity or eligibility.
- Verification validates proof bundles, exact authenticated authority/signer data, algorithm policy, signed validity, ticket status and configured eligibility inputs.
- Eligibility is application/domain-specific. It belongs behind `TicketEligibilityEvaluator` and must use independently authenticated context.
- Redemption is stateful and must be an atomic store operation after a valid verification result.
- Never present parse success or a valid signature alone as an admission result.
- Never claim that verification consumes a single-use or limited-use ticket.

### Authority and signer trust

- Never trust public keys because they appear in a ticket, proof, metadata object or untrusted downloaded bundle.
- Trust anchors must be provisioned independently of the ticket and the replaceable trust bundle.
- Authority manifests, signer rosters, issuer delegations, key transitions, status snapshots and context snapshots must be authenticated before use.
- Use the exact roster revision/digest pinned by the ticket. Historical tickets may need their historical roster and authority key after rotation.
- Missing, stale, incomplete, forked, invalid or rolled-back trust state must not be converted into a trusted result.
- Issuer signers require authority-signed delegation and the correct scope at the time of issuance.
- Authority and issuer signatures are always separate mandatory roles. Staff and holder signatures do not replace either.
- A role, principal, signer ID, key ID, fingerprint, scope or algorithm mismatch must fail closed.

### Event context and profile eligibility

- The event-entry profile is `event-entry@1`. MajikTicket does not own the event domain and must not invent a consumer-specific profile version.
- A signed `eventId` claim is compared with an expected event ID provided independently by the scanner/application.
- Do not derive the scanner's expected EventId, gate, date, session, route, venue or caller identity from the ticket being checked.
- A schedule revision in event claims is not the same as `AuthorityContextReference.revision`.
- Authority context must preserve its explicit freshness and resolution states.
- A context update cannot extend the immutable signed ticket expiry.
- Outer ticket metadata is display-only and must never authorize admission, payment, ownership, cancellation or access.
- Online join secrets and reusable access tokens must not be placed in ticket data.

### Redemption and idempotency

- A redemption store must check usage and commit the receipt atomically.
- The canonical ticket digest must bind the verification result to the exact ticket payload being redeemed.
- The exact redemption ID and timestamp must be persisted and reused for an uncertain retry.
- Reusing a redemption ID with different request content must be rejected as a conflict.
- A file-backed ledger provides same-host atomicity only. Do not describe it as a multi-host/global ledger.
- A hash chain does not by itself detect restoration of an older valid snapshot; retain a checkpoint independently.
- Receipt imports require independent receipt-signer verification and binding to the originating finalized ticket.
- Do not claim one-use guarantees across disconnected scanners or separate local stores without an explicit coordination design.

### Key handling

- Use MajikKey handles and the supported signing adapters. Do not extract raw private-key bytes to implement another signing path.
- Never log, commit, serialize into ticket data, or expose mnemonic phrases, recovery phrases, vault passphrases, raw private keys or dangerous JSON.
- Never accept dangerous key JSON as an ordinary persistence format or auto-detect it by inspecting untrusted fields.
- Locked or unavailable signing keys must fail explicitly. Do not silently generate or substitute another key.
- Keep the public signer descriptor separate from its private-key handle.
- Do not add secrets to test fixtures, source examples, snapshots, issue comments or workflow output.

## 5. Source layout and preferred ownership

Follow the existing layout. Do not reorganize directories without a concrete compatibility or maintainability reason.

- `src/core/domain/` — immutable domain models, profile shapes, validity, policy, proofs and result types.
- `src/core/identity/` — canonical branded identifiers and digest wrappers that reuse upstream Majik Signature types.
- `src/core/ports/` — provider and application integration interfaces. Keep these generic and platform-independent.
- `src/core/profiles/` — versioned profile registry and built-in profile handlers.
- `src/core/protocol/` — protocol dispatch and version-specific wire handlers.
- `src/core/cbor/` — deterministic CBOR implementation and limits.
- `src/core/validation/` — strict input and profile/policy validation.
- `src/core/services/` — issuance, verification, redemption, authority trust and other lifecycle services.
- `src/core/utils/` — parsing, serialization, inspection and primitives.
- `src/adapters/` — cryptographic or platform integration adapters.
- `src/node/` — public Node-only exports.
- `src/cli/` — CLI host contracts, command setup and execution.
- `test/` — behavior and compatibility tests.

Place new functionality according to responsibility. Avoid importing from another subsystem's private implementation file when a public barrel or port already exists.

## 6. Public API and TypeScript conventions

- Preserve the existing ESM package conventions, TypeScript configuration and explicit `.js` relative import specifiers in source.
- Use `import type` for type-only imports.
- Prefer readonly properties, immutable snapshots and defensive copies for public domain data.
- Keep public input and output types explicit. Use discriminated unions for result/status states rather than loose booleans.
- Keep error codes typed and stable. Do not make callers parse error message strings to determine behavior.
- Do not widen public APIs to `any` to avoid type errors. Use `unknown` at untrusted boundaries and validate before narrowing.
- Add meaningful JSDoc to every exported public class, interface, type, enum, constant and function. Document public methods, constructor options, parameters, return values, failure cases and security-sensitive behavior.
- Examples in JSDoc must match the exact current API and package export path.
- Do not expose private fields or internal mutable state merely to make testing or integration easier.
- Keep provider interfaces narrow. Prefer a new generic port over coupling core services to an application or database.

### Export policy

- Source files are not automatically public APIs.
- Add public exports deliberately through the intended barrel(s) and package export map.
- Keep Node-only types and adapters out of portable root exports unless the package architecture explicitly intends them to be portable.
- Keep CLI-only helpers out of the main runtime API.
- Add package-export tests for every new public subpath or adapter.
- Do not document a source-only class as publicly importable unless the package barrel/export map actually exposes it.

## 7. Testing expectations

Every behavior change needs tests. Add security-negative tests, not just happy paths.

### Minimum validation before proposing a PR

~~~sh
npm ci
npm run typecheck
npm test
npm run build
npm run test:package
~~~

Run the integration suite when changing provider, trust, file-storage, network or cross-package behavior:

~~~sh
npm run test:integration
~~~

Use the exact scripts in the current `package.json`; do not invent or silently rename commands. Report clearly when a command cannot run and why.

### Test design

- Test public behavior through public exports where appropriate.
- Keep unit tests deterministic with injected clocks, identifiers, storage and providers.
- Use adversarial cases for malformed, oversized, duplicate, stale, forked, wrong-role, wrong-key and mismatched-ticket inputs.
- Test exact retries and conflict cases for redemption.
- Test historical signer resolution through key rotation.
- Test missing/stale trust, status, holder and context inputs.
- Test that fail-closed states remain fail-closed.
- Test that the portable build does not import Node-only modules.
- Test published-package exports, not just `src/` import paths.
- Do not weaken a test only to make it pass. If the correct behavior changes, update the specification and explain why.

## 8. Documentation rules

Keep the public root documentation accurate and internally linked:

- `README.md` — project overview and entry point.
- `API_REFERENCE.md` — exported types and APIs.
- `INSTALLATION_GUIDE.md` — implementation and integration examples.
- `CLI_README.md` — CLI behavior and configuration.
- `SECURITY.md` — threat boundaries, safe operation and vulnerability reporting.
- `MJKTIX_SPEC.md` — normative wire/protocol rules.
- `MAJIK_EVENT_README.md` — event-domain integration contract for MajikEvent and other event applications.
- `CONTRIBUTING.md` — contributor setup and review expectations.
- `AGENTS.md` — repository-wide instructions for AI coding agents and other automated contributors.

When changing a public API, update its JSDoc and API reference. When changing an integration boundary, update the installation guide and relevant example. When changing wire semantics, update `MJKTIX_SPEC.md` and conformance tests. Do not retain redundant planning documents that duplicate current public documentation unless they have a clear active development purpose.

Clearly distinguish:
- implemented API from proposed consumer-side code;
- normative protocol requirements from examples;
- required setup from optional behavior;
- local atomicity from distributed coordination;
- verification success from admission and redemption success.

Never leave a code example that imports an unexported source file or invents a helper that does not exist.

## 9. CLI rules

- The CLI is a Node.js integration surface, not the protocol core.
- The CLI does not generate cryptographic keys. Key generation belongs to MajikKey.
- The CLI uses an operator-owned local ESM provider module and opaque key references.
- Never accept raw private-key bytes, mnemonic phrases, recovery phrases or passwords as CLI arguments.
- A host provider is trusted executable code; document this explicitly.
- Inspection is not verification. Verification is not redemption.
- A trust-bundle structural inspection does not authenticate the root trust chain.
- Preserve exclusive output creation, atomic session writes, locking and explicit exit codes.
- Validate every new command and option against tests and the CLI README.

## 10. Change workflow for AI agents

For every non-trivial task:

1. Inspect the working tree, branch, package scripts and relevant source/tests before editing.
2. Read the relevant protocol specification and security policy.
3. Identify the public contract and the owning subsystem before choosing files to change.
4. Check exact imports and exports. Do not assume an internal source file is public.
5. State the intended scope and compatibility impact in the work summary.
6. Prefer a small, reviewable change over unrelated refactoring.
7. Add or update tests before weakening implementation constraints.
8. Update JSDoc and documentation in the same change as public behavior.
9. Run typecheck, tests, build, package tests and relevant integration tests.
10. Review the final diff for accidental protocol changes, secrets, generated files, unrelated formatting, missing exports and stale docs.
11. Report exactly what was tested, what was not tested, and any remaining risks.

Do not claim that a test passed unless it was actually run and its result was observed. Do not claim a release was published unless registry publication was verified. Do not claim code was merged unless GitHub reports it as merged.

### Do not do these things

- Do not add a MajikEvent dependency to MajikTicket.
- Do not create a second event-entry profile or ticket protocol to accommodate a consumer.
- Do not bypass public adapters by importing private implementation internals.
- Do not silently downgrade cryptographic algorithms or trust requirements.
- Do not treat ticket-contained keys or metadata as trust anchors.
- Do not turn indeterminate verification into success.
- Do not combine verification and redemption into one implicit boolean.
- Do not weaken parser limits, signature requirements, authorization, or idempotency without a reviewed security rationale.
- Do not add unverified package names, APIs, scripts, commands or exports to documentation.
- Do not commit secrets, build artifacts, local databases, private pending sessions, or machine-specific configuration.
- Do not perform drive-by changes to unrelated source files.

## 11. Pull request completion checklist

Before opening or handing over a PR, confirm:

- [ ] The change belongs in MajikTicket and respects the dependency direction.
- [ ] Protocol and API compatibility have been evaluated.
- [ ] Every public declaration and method has meaningful JSDoc.
- [ ] Tests cover expected behavior and security failures.
- [ ] Typecheck passes.
- [ ] Unit tests pass.
- [ ] Build passes.
- [ ] Package export tests pass.
- [ ] Integration tests pass when relevant.
- [ ] Documentation and code examples match actual exports.
- [ ] No secret or environment-specific file was added.
- [ ] The final summary distinguishes verified results from work not performed.

These rules are repository-wide defaults. A task-specific user instruction may narrow the requested work, but it must not override protocol correctness, security invariants, or the one-way MajikTicket/MajikEvent dependency boundary.
