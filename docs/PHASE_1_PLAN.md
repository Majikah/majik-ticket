# Phase 1 — Domain Model and API Contracts

**Status:** Ready to start after the Phase 0 closeout; Phase 1 implementation has not started.  
**Baseline:** Phase 0 was accepted on 2026-12-22 through the maintainer's merge of [PR #1](https://github.com/Majikah/majik-ticket/pull/1), [PR #2](https://github.com/Majikah/majik-ticket/pull/2), and [PR #3](https://github.com/Majikah/majik-ticket/pull/3).  
**Primary goal:** establish a typed, compilable, testable TypeScript contract surface before implementing the MJKTIX V1 wire format or cryptographic workflows.

## 1. Purpose

Phase 1 turns the approved Phase 0 design into explicit TypeScript domain types, service contracts, dependency-injected provider ports, validation boundaries, typed errors, protocol-dispatch interfaces, and a testable CLI command shell.

Phase 1 is a contract and scaffold phase. It must not imply that a draft is an issued ticket, that parsing establishes trust, or that an unimplemented command has performed an operation.

## 2. Entry baseline and repository observations

The following must be reconciled at the start of Phase 1 rather than silently assumed:

- The repository has no `src/` implementation tree or test suite yet. The TypeScript configurations already target `src/**/*`, and a Vitest configuration is present.
- The current package manifest identifies the package as `majik-ticket` at version `1.0.0`, while the approved project documents propose `@majikah/majik-ticket`. Confirm the intended npm identity and pre-release/version policy before any publication; do not silently publish or rename the package.
- The manifest already declares Majik Key, Majik Signature, CBOR, Commander, and compression dependencies even though the corresponding runtime capabilities are not implemented. Audit each dependency against its actual first consuming phase, move or remove premature dependencies where appropriate, and do not add a dependency solely because it appears in a future design.
- There is no GitHub Actions workflow or existing CI evidence. Decide separately when CI is warranted and review workflow permissions before introducing it; Phase 1 does not need to add a workflow just to claim a green build.

These are repository setup tasks, not reasons to start Phase 2 or to freeze the specification.

## 3. Phase 1 invariants

1. **Authority is generic.** Every finalized ticket will require the generic ticket-authority role. For EventTicket, MajikEvent's event-owner key fulfills that role. The issuer remains a separate mandatory signer.
2. **Dependency direction is one-way.** MajikEvent may compose MajikKey and MajikTicket and implement MajikTicket's ports. MajikTicket must not import MajikEvent, including type-only imports.
3. **Identity and digests stay distinct.** `eventId` and `ticketId` are distinct UUIDv4 values generated with a CSPRNG. Authority IDs, key IDs, UUIDs, fingerprints, and content digests must not be conflated.
4. **Reuse MajikHash.** Use Majik Signature's public `MajikHash` abstraction and algorithm identifiers. Confirm the exact package exports, constructors, registry, and supported algorithms before coding the adapter; do not create a parallel hash registry or infer an algorithm from digest length.
5. **Drafts are not tickets.** A draft is unissued input. A parsed document is untrusted data. A finalized ticket is immutable. These states must be explicit in the types and service contracts.
6. **Operations remain separate.** Parsing, cryptographic verification, eligibility evaluation, authorization, and stateful redemption are distinct boundaries.
7. **Fail closed.** Unsupported versions, unknown critical requirements, incomplete mandatory signer sets, unsupported algorithms, and unavailable required providers must never produce a success-shaped result.
8. **No premature wire or crypto implementation.** Phase 1 defines contracts only for CBOR, signing, verification, authority updates, and redemption persistence. Their concrete implementations belong to later phases.

## 4. Work packages

### WP0 — Repository and package baseline

- Confirm the npm package name, scope, versioning policy, package description, entry points, exports, published files, and eventual CLI binary aliases.
- Align build and type-check configurations with the actual source layout.
- Establish the source and test directory conventions.
- Make `build`, `typecheck`, and `test` scripts accurate and runnable; do not leave scripts that imply coverage that does not exist.
- Audit dependencies and place them in the phase where they are first needed.
- Keep publication and release out of scope.

### WP1 — Identity and shared values

- Define branded `EventId`, `TicketId`, `AuthorityId`, authority key IDs, signer IDs, profile IDs, and algorithm-tagged digest types.
- Add UUIDv4 parsing and validation, including version and RFC variant checks.
- Define an injectable CSPRNG-backed UUID provider with deterministic test injection. Production generation must not use `Math.random()`, timestamps, counters, or content-derived IDs.
- Add a narrow adapter around Majik Signature's public `MajikHash` API after verifying the installed package contract.
- Preserve the distinction between `MajikKey.fingerprint` and MajikTicket digest values.

### WP2 — Domain model and validation contracts

- Define authority, issuer, staff signer, holder, profile, validity, usage, recipient-acceptance, extension, and ticket-context types.
- Define the EventTicket profile's stable `eventId` and issuance-time schedule revision reference without importing MajikEvent models.
- Define explicit bearer and holder-bound modes.
- Define immutable draft and finalized-ticket semantics, including replacement/supersession references where needed.
- Define namespaced, bounded extension contracts and the handling of unknown critical extensions.
- Add structural validators for Phase 1 domain input. Do not claim these validators perform cryptographic trust verification.

### WP3 — Service and provider ports

Define narrow, dependency-injected contracts for:

- Draft / document factory and profile registry.
- Ticket issuer and signer provider.
- Generic `TicketAuthorityProvider` and authority trust resolver.
- `AuthorityContextResolver` and its current, stale, missing, incomplete, and invalid context states.
- Ticket verifier and eligibility-context inputs.
- Clock / time source and bounded clock-skew policy.
- Redemption store interface and atomic consume operation contract.

The redemption-store interface may be typed in Phase 1, but no concrete database or persistence adapter is part of this phase.

### WP4 — Errors, results, and protocol dispatch

- Define stable error categories and codes for malformed input, unsupported version, invalid policy, missing trust, incomplete proofs, expiry, provider unavailability, and storage failure.
- Define discriminated verification and authorization results. Never use a single boolean that hides whether parsing, trust, policy, expiry, or context evaluation failed.
- Define a version-neutral protocol-handler interface and strict dispatcher.
- Define the V1 handler contract without implementing deterministic CBOR or a frozen wire mapping.
- Make unsupported or unimplemented operations return explicit not-implemented / unsupported outcomes, never a placeholder success.

### WP5 — CLI command shell

- Register the proposed Commander command groups through injected operation handlers.
- Keep command parsing and output formatting separate from domain behavior.
- Define JSON output and exit-code contracts.
- Ensure every not-yet-implemented operation reports that it is unavailable and does not create a final output file or print success.
- Do not add a second signing, verification, or redemption implementation in the CLI.

### WP6 — Tests and developer documentation

- Add Vitest coverage for UUID validation and generation injection, domain validators, type-level contracts where practical, provider boundaries, result discrimination, protocol dispatch, and CLI routing / not-implemented behavior.
- Add positive, negative, and adversarial cases for mandatory authority and issuer role separation, duplicate signer identities, holder policy, expiry representation, and unknown critical inputs.
- Generate or verify declaration output and review the public export surface.
- Update the API documentation, architecture, checklist, and examples to match the code actually shipped in this phase.

## 5. Candidate source layout

This is a starting map, not a requirement to create empty folders or abstractions. Add modules only when a contract has a concrete consumer.

```text
src/
  index.ts
  domain/
  identity/
  validation/
  ports/
  services/
  protocol/
    types.ts
    dispatcher.ts
    v1/
  adapters/
    majik-hash/
  cli/
    index.ts

test/
  identity/
  domain/
  validation/
  ports/
  protocol/
  cli/
```

Keep the CLI entry point separate from the library's default public entry point. The exact module layout may be adjusted during implementation while preserving the dependency rules.

## 6. Phase 1 deliverables

- A package scaffold whose metadata and scripts match the actual project state.
- A compilable TypeScript library with an intentional public export surface.
- Branded identity and digest types, UUIDv4 validation, and injectable CSPRNG-backed ID generation.
- Domain input/value contracts and structural validators.
- Typed provider ports, service contracts, errors, and discriminated results.
- A strict protocol dispatcher and V1 handler interface, without a V1 serializer.
- A Commander shell that routes to injected handlers and honestly reports unimplemented operations.
- Vitest coverage for the contracts and validation boundaries.
- Updated API reference and phase checklist.

## 7. Phase 1 exit criteria

Phase 1 is complete only when:

- The package identity and version policy are explicitly resolved, with no publication performed.
- Build, type-check, and test commands run successfully from a clean install.
- Public declarations compile and the documented exports match the actual package exports.
- The domain model prevents drafts, parsed input, finalized tickets, and verification results from being confused.
- Authority and issuer roles are separately represented, and EventTicket authority mapping remains profile-scoped.
- UUIDv4 and MajikHash contracts are tested without creating a parallel digest abstraction.
- Provider ports and result types are dependency-injected, typed, and covered by tests.
- Unsupported protocol versions and unimplemented operations fail closed.
- CLI routing is tested and does not report placeholder success.
- Phase 1 checklist items are checked only against merged implementation and test evidence.

## 8. Explicitly out of scope

- Deterministic CBOR encoding, decoding, canonicalization, golden wire vectors, and final V1 field mapping — Phase 2.
- Ticket signing, multi-party proof collection, envelope sealing, and finalization attestation — Phase 3.
- Concrete cryptographic verification and eligibility evaluation — Phase 4.
- Concrete durable redemption storage, concurrency, and signed receipts — Phase 5.
- Authority-manifest wire format, full key lifecycle, revocation distribution, and synchronization — Phase 6.
- Fully operational CLI commands, packaging release, fuzzing, and release hardening — Phase 7–8.

## 9. Suggested PR sequence

1. **Package and test scaffold:** reconcile package metadata and dependencies; align build/type-check/Vitest scripts; introduce the initial source/test layout.
2. **Identity and domain contracts:** add UUIDv4 values, the CSPRNG provider, MajikHash adapter contract, core domain types, and structural validators.
3. **Ports and result model:** add authority/signer/trust/context/clock/redemption interfaces, typed errors, and discriminated results.
4. **Protocol and CLI shells:** add strict dispatch, V1 handler contract, Commander routing, and honest not-implemented behavior.

Each PR should remain focused, update `CHECKLIST.md`, and record actual build and test evidence. Do not begin Phase 2 until Phase 1's exit criteria are met.
