# Phase 1 — Domain Model and API Contracts

**Status:** Complete — PR #5 merged; maintainer confirmed clean install, typecheck, build, and Vitest suites pass.  
**Baseline:** Approved Phase 0 design accepted on 2026-12-22 through merged PRs #1–#3 and closeout PR #4.  
**Primary goal:** establish a typed, testable TypeScript contract surface before implementing the MJKTIX V1 wire format or cryptographic workflows.

## 1. Delivered scaffold

The root public class is `MajikTicket` in `src/majik-ticket.ts`. It is a protocol-aware orchestrator that detects the structured MJKTIX format/version, delegates to an exact handler, and never downgrades or retries another version. The default registry contains the V1 contract handler; its parse/serialize operations remain explicit Phase 2 not-implemented outcomes.

The source tree supplies:
- Branded UUIDv4 identifiers and a Web Crypto-backed injectable identifier provider.
- The public Majik Signature `MajikHash` integration and SHA3-512 default digest helper.
- Typed authority, issuer, signer, holder, validity, usage, profile, extension, proof, verification, authorization, and redemption contracts.
- Immutable draft and ticket document classes, a structurally finalized ticket class, and typed profile subclasses.
- Six built-in profile validators and an extensible profile registry.
- Generic authority, signer, trust, context, clock, and redemption-store ports.
- Factory, issuer, verifier, and redeemer service boundaries.
- Stable typed errors and discriminated result types.
- A Commander CLI shell that routes injected handlers and reports unimplemented operations honestly.
- Vitest unit tests for identity, digests, profiles, policies, documents, protocol dispatch, factory behavior, redemption preconditions, CLI routing, and errors.

## 2. Phase 1 invariants

1. Every finalized ticket requires the generic authority and distinct issuer roles. The EventTicket event-owner key implements the authority role.
2. MajikEvent may compose MajikTicket and implement its generic ports; MajikTicket imports no MajikEvent package or type.
3. Event and ticket IDs are separate UUIDv4 values generated with a CSPRNG. Authority, issuer, signer, key-entry, verifier, and digest identities remain distinct.
4. Digest fields reuse Majik Signature's public `MajikHash`; supported algorithms are resolved through Majik Signature's public registry.
5. Drafts, parsed documents, structurally finalized tickets, verification, authorization, and redemption are separate states/operations.
6. Missing implementations and unsupported protocol versions fail closed.
7. Phase 1 introduces no CI/workflow files.

## 3. Repository and package baseline

- Keep the existing package name and version chosen in the repository manifest; this PR does not rename or publish it.
- Update the package description and keywords to describe the offline-first protocol and SDK.
- Add package exports and `mjktix` / `majik-ticket` CLI executable aliases.
- Use `src/index.ts` as the library entry and `src/majik-ticket.ts` as the public orchestrator implementation.
- Build the library with `tsconfig.build.json`; type-check source and tests with the root/test configs.
- Keep dependencies only where consumed. MajikTicket uses Majik Key types, Majik Signature's hash/algorithm APIs, and Commander. CBOR/compression are owned by later phases and remain transitive through Majik Signature as needed.

## 4. Source layout

```text
src/
  index.ts
  majik-ticket.ts
  errors/
  identity/
  domain/
  validation/
  ports/
  profiles/
  protocol/
    v1/
  services/
  cli/
```

## 5. Phase boundaries

Not implemented in Phase 1:
- Deterministic CBOR encoding/decoding, strict V1 wire mapping, conformance vectors, and binary format detection — Phase 2.
- Authority/issuer/staff signing, holder acceptance collection, envelope sealing, and finalization attestation — Phase 3.
- Concrete cryptographic verification and eligibility evaluation — Phase 4.
- Concrete durable redemption storage and concurrency guarantees — Phase 5.
- Authority manifest wire format, key lifecycle records, revocation distribution, and synchronization — Phase 6.
- Fully operational business CLI commands and release hardening — Phase 7–8.

## 6. Maintainer validation

The maintainer confirmed these commands pass from the local environment after merging PR #5:

```sh
npm ci
npm run typecheck
npm run build
npm test
```

No CI workflows were introduced by this phase, as intended. The Phase 1 exit gate is satisfied.
