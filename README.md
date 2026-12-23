# MajikTicket

**A CBOR-first, offline-first ticketing protocol and TypeScript SDK for cryptographically verifiable tickets.**

MajikTicket defines a portable ticket document and the lifecycle services for issuing, parsing, verifying, presenting, and redeeming tickets. Its common protocol supports event admission, queues, boarding, reservations, claims, access passes, and application-defined profiles.

> **Project status:** Phases 0–6 are delivered. Phase 7 Batch 1 regression coverage was merged in [PR #27](https://github.com/Majikah/majik-ticket/pull/27) and [PR #28](https://github.com/Majikah/majik-ticket/pull/28); the initial SDK-backed CLI workflows were merged in [PR #30](https://github.com/Majikah/majik-ticket/pull/30). The SDK now includes an authority-scoped metadata-refresh service and a Node-only pinned HTTPS GET provider available from `majik-ticket/node`. The bundled transport checks DNS answers, pins the connection, verifies the TLS peer, bypasses environment proxies, and enforces strict response bounds. Live DNS/TLS/rebinding integration tests, persistent multi-step issuance, ledger/trust import/export commands, remaining adversarial coverage, broader profile testing, and release hardening remain open. Neither these integrations nor the regression suites constitute an independent security certification or complete MJKTIX V1 conformance.

## What the SDK provides

- A typed ticket domain model with separate authority, issuer, staff signer, holder, verifier, and redeemer responsibilities.
- MJKTIX V1 documents using canonical deterministic CBOR, strict version dispatch, bounded parsing, and an authenticated payload separated from replaceable display metadata.
- Multi-party issuance with mandatory authority and issuer proofs, policy-controlled staff signatures, optional or required holder acceptance, envelope sealing, and a separate authority finalization attestation.
- Offline consumer verification using independently provisioned trust, authenticated signer rosters, status/revocation evidence, authority context, holder identity, and application eligibility.
- Durable local redemption with an atomic file-backed reference store, signed receipts, idempotent retries, and checkpoint-aware restore.
- Phase 6 authority manifests, key transitions, issuer delegation, signed status/context chains, portable trust bundles, and transport-neutral receipt reconciliation.
- A Node.js CLI that delegates supported operations to the same public services as TypeScript applications.
- An explicit, opt-in metadata refresh service plus a Node-only GET transport with DNS pinning and bounded HTTPS response handling; the original local ticket snapshot is preserved when refresh fails.

## Important security boundaries

- **Parsing is not verification.** A parsed ticket remains untrusted until the verification service validates its proof bundle and independent trust inputs.
- **Verification is not redemption.** A valid result does not prove that a single-use or limited-use allowance remains.
- **Event identity is not scanner context.** An EventTicket's signed `eventId` identifies its intended event. The scanner must supply its expected event ID from independently trusted local configuration; missing required event context must not be treated as a pass.
- **Holder binding is key binding, not device binding.** A bound-holder ticket requires an authenticated presenter fingerprint. The same holder key can be used on more than one device.
- **Bearer tickets are copyable.** Disconnected scanners with separate local ledgers cannot guarantee globally unique redemption. Use an appropriately coordinated store, authenticated quota allocation, or later receipt reconciliation for the deployment's coordination model.
- **Expiry is an immutable signed claim.** An authority-context or schedule update cannot extend a ticket's signed `expiresAt`. In V1, issue a replacement ticket when the entitlement must extend beyond that boundary.
- **Trust is provisioned independently.** Public keys embedded in a ticket or trust bundle do not authenticate themselves. Root anchors and rollback checkpoints must be provisioned out of band.
- **CLI provider modules are trusted code.** They resolve local key references and provide independently authenticated scanner/holder context. Never supply private-key bytes, seeds, mnemonics, recovery phrases, or passphrases as CLI arguments.

## Package and runtime

The package manifest declares the npm package name `majik-ticket`, version `1.0.0`, and Node.js `>=22.12.0`. The root export is browser-safe; the `./node` export contains Node.js-specific storage adapters. The package registers `mjktix` as its primary executable and `majik-ticket` as an alias to the same entry point.

Supported initial CLI workflows are draft validation, single-invocation issuance, inspect, verify, and redeem. Verify and redeem are separate operations; redeem verifies first and requires an attempt file to preserve retry identity. Multi-step `cosign`/`finalize` are not available until the SDK has a persistent pending-issuance contract. Ledger/trust operational commands also remain open. See the [CLI guide](docs/CLI.md) and [API reference](docs/API_REFERENCE.md).

Do not assume the package has been published to a registry merely because its manifest contains a version.

## Documentation

| Document | Purpose |
| --- | --- |
| [MJKTIX specification](MJKTIX_SPEC.md) | Protocol, payload, proof, CBOR, versioning, and conformance requirements. |
| [API reference](docs/API_REFERENCE.md) | Implemented public API, resolver contracts, authority trust, and redemption services. |
| [Architecture](docs/ARCHITECTURE.md) | Module boundaries, dependencies, service responsibilities, and adapter design. |
| [Ticket lifecycle](docs/TICKET_LIFECYCLE.md) | Issuance, holder acceptance, finalization, presentation, verification, and redemption. |
| [Offline verification guide](docs/OFFLINE_VERIFICATION.md) | Host-side trust, identity, clock, context, and eligibility integration. |
| [Authority updates](docs/AUTHORITY_UPDATES.md) | Signed context updates, rescheduling, cancellation, revocation, replacement, and future amendments. |
| [Display metadata](docs/DISPLAY_METADATA.md) | Typed metadata, validation, serialization, and safe refresh boundaries. |
| [V1 display metadata encoding](docs/V1_DISPLAY_METADATA.md) | Exact V1 JSON/CBOR mapping, binary representations, and size limits. |
| [Identity and hashing](docs/IDENTITY_AND_HASHING.md) | UUIDv4 identifiers, MajikHash, digest scopes, and domain separation. |
| [CLI guide](docs/CLI.md) | Provider composition, commands, output/exit contracts, and operational limitations. |
| [Threat model](docs/THREAT_MODEL.md) | Threats, trust boundaries, mitigations, and explicit non-claims. |
| [E2E test matrix](docs/E2E_TEST_MATRIX.md) | Regression coverage by lifecycle stage and security boundary. |
| [Implementation history](docs/IMPLEMENTATION_HISTORY.md) | Accepted design decisions and phase delivery history. |
| [Roadmap](ROADMAP.md) | Current phase status and remaining work. |
| [Development checklist](CHECKLIST.md) | Detailed implementation, adversarial, and release gates. |
| [Contributing](CONTRIBUTING.md) | Contribution, documentation, security, and validation expectations. |

## Development

Use Node.js `>=22.12.0`.

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run test:package
```

The package scripts are defined in `package.json`. The package export smoke test runs as part of `prepublishOnly`, along with typecheck and the complete Vitest suite. See [CHECKLIST.md](CHECKLIST.md) for the remaining runtime/release gates.

## Project principles

MajikTicket is a protocol and SDK, not a ticket marketplace, payment processor, identity provider, certificate authority, trusted clock, or cloud synchronization service. Event-specific workflows belong in a higher-level integration such as MajikEvent. MajikTicket exposes generic ports and does not depend on MajikEvent.

No command or API should report success until its underlying operation has completed and its result has been checked.
