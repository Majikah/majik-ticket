# MajikTicket Core Consolidation, DRY Primitives, and Developer Utilities

**Status:** Approved design
**Date:** 2026-12-23
**Target:** `Majikah/majik-ticket`

## Intent

Reorganize MajikTicket so the protocol, domain, lifecycle, and reusable logic have one clear home under `src/core`. Eliminate genuinely duplicated implementation through shared, pure functions where practical. Add a curated `majik-ticket/utils` package entry that makes common SDK workflows easier without creating parallel implementations or weakening protocol/security boundaries.

The refactor must preserve the SDK's existing features, semantics, wire compatibility, security boundaries, runtime support, and public root API.

## Goals

- Physically consolidate portable core modules under `src/core`, not merely add a façade folder.
- Keep runtime-specific adapters, CLI code, and Node-only exports outside core.
- Centralize repeated implementation in shared core modules and prefer pure functions for deterministic operations.
- Add `src/core/utils/index.ts` as the curated developer-facing convenience API.
- Export `majik-ticket/utils` through package.json with `types`, `import`, and `default` targets under `dist/core/utils`.
- Preserve existing package entry points and root exports, including `majik-ticket/cbor`, `majik-ticket/cli`, and `majik-ticket/node`.
- Add tests that prove the new structure and exports do not change behavior.

## Non-goals

- No MJKTIX V1 wire-format or canonicalization changes.
- No change to signature algorithms, signer requirements, trust resolution, verification outcomes, ticket expiry, redemption semantics, or metadata refresh trust rules.
- No movement of filesystem, HTTPS, CLI, or other host-specific code into core.
- No parallel parsing, serialization, validation, cryptographic, or migration implementations inside utilities.
- No speculative V2 migration/upgrade API. The current implementation supports MJKTIX V1 only; a migration API must wait for a real supported source/target version pair and explicit conversion rules.
- No arbitrary file splitting merely to reduce line counts.

## Approaches considered

### A. Physical core consolidation — selected

Move portable modules into `src/core`, update internal dependencies, and retain compatibility through existing package façades. Put shared low-level helpers and developer conveniences under `src/core/utils`, exposing only a curated set through its barrel. Keep adapters, CLI, and Node runtime modules outside core.

This achieves the requested organization, enforces the dependency boundary, and makes future protocol evolution easier to reason about.

### B. Core façade over the existing layout — not selected

Create `src/core/index.ts` while leaving current folders in place. This is lower-risk initially but only hides the existing fragmented structure and does not satisfy the requested physical consolidation.

### C. Move all code into core — not selected

Move CLI, filesystem storage, HTTPS transport, and runtime integrations into core. This couples the portable SDK engine to host-specific facilities and weakens the current architecture.

## Target structure

```text
src/
├── core/
│   ├── domain/
│   ├── identity/
│   ├── errors/
│   ├── validation/
│   ├── cbor/
│   ├── protocol/
│   │   └── v1/
│   ├── profiles/
│   ├── ports/
│   ├── services/
│   ├── utils/
│   │   ├── primitives/
│   │   ├── builders.ts
│   │   ├── parsing.ts
│   │   ├── serialization.ts
│   │   ├── inspection.ts
│   │   └── index.ts
│   ├── majik-ticket.ts
│   └── index.ts
├── adapters/
├── cli/
├── node/
└── index.ts
```

The precise primitive file set is finalized during the DRY audit. Expected candidates include shared object/property inspection, safe JSON snapshotting, canonical timestamp checks, and byte/text operations. Format-specific validation and error mapping remain in their owning protocol/domain modules.

## Architectural boundaries

- `core` must not import `adapters`, `cli`, `node`, or any Node-only module.
- `adapters` may depend on core ports, types, and services but must not duplicate core domain/protocol logic.
- `cli` and `node` remain composition/runtime boundaries and may use adapters.
- Core internal imports use focused module paths, never the `core/index.ts` or `utils/index.ts` barrel, avoiding circular dependencies.
- Existing root exports remain compatible. The existing `./cbor` entry will point to the relocated `dist/core/cbor/index` output.
- Package subpath exports are explicitly smoke-tested after build.

## DRY and pure-function rules

1. One authoritative implementation for each genuinely shared operation.
2. Extract deterministic operations into pure functions when this improves testability and does not hide injected dependencies.
3. Keep clocks, randomness, storage, network, and key operations explicit through ports or options.
4. Reuse primitives for common mechanics while retaining field-specific validation messages, error codes, size limits, and protocol-specific acceptance rules.
5. Do not collapse distinct timestamp profiles into one behavior. General canonical UTC timestamps and exact-millisecond V1 event timestamps retain their current acceptance rules.
6. Do not merge generic JSON cloning with metadata cloning unless support for `MajikMoney` and `Uint8Array` remains exact and tested.
7. Do not duplicate canonical payload construction or protocol dispatch in the convenience API.
8. Utilities must delegate to existing factories, protocol handlers, validators, serializers, and services.

## Developer-facing utilities

The first `./utils` release should expose a small set of clear workflows:

- Draft construction: `createTicketDraft(input, factoryOptions?)`.
- Protocol detection: `detectTicketProtocol(input, ticketOptions?)`.
- Binary parsing: `parseTicket(bytes, ticketOptions?)`.
- JSON-object parsing: `parseTicketJSON(input, ticketOptions?)`.
- Strict JSON-text parsing: `parseTicketJSONText(text, ticketOptions?, parserOptions?)`.
- Binary serialization: `serializeTicket(document, ticketOptions?)`.
- JSON inspection serialization: `serializeTicketJSON(document, ticketOptions?)`.
- Structural inspection: `inspectTicket(document)` and `inspectTicketBytes(bytes, ticketOptions?)`. In-memory documents expose their protocol version; container version is included only when inspecting a serialized input whose header has been detected.
- Canonical V1 payload builders: typed wrappers or carefully named re-exports of the existing canonical payload bytes/digest functions.

Inspection is explicitly structural. It must state that verification was not performed and trust remains unverified. It must never infer authenticity, eligibility, revocation status, or redemption availability.

Migration/upgrade helpers are deferred until a second real protocol/container version or another supported source format exists. Utilities must not label ordinary parse-and-reserialize as migration.

## Compatibility and package exports

- Keep the root `majik-ticket` API intact; new helpers may be additive.
- Keep existing `./cli`, `./cbor`, and `./node` subpaths functional.
- Add `./utils`:
  - `types: ./dist/core/utils/index.d.ts`
  - `import: ./dist/core/utils/index.js`
  - `default: ./dist/core/utils/index.js`
- Update package-export smoke tests to require and import `./utils`.
- Update all source and test imports after relocation.
- Prefer aliases/deprecation over breaking semantic renames. Rename only where the existing name materially misrepresents behavior.

## Validation and acceptance

Every PR runs:

```powershell
npm run typecheck
npm test
npm run build
npm run test:package
```

Acceptance requires:
- identical existing test behavior and all existing tests passing;
- no core-to-adapter/runtime dependency;
- root and existing package subpath compatibility;
- a built and importable `majik-ticket/utils` entry with matching declarations;
- new utility tests that check behavior and explicitly unverified inspection semantics;
- no claim of V2 migration/upgrade support;
- focused refactoring of oversized modules only where cohesive responsibilities or real duplication are identified;
- architecture, API reference, checklist, and relevant package documentation updated to match the implementation.
