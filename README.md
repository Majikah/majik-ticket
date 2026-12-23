# MajikTicket

**A CBOR-first, offline-first ticketing protocol and TypeScript SDK for cryptographically verifiable tickets.**

MajikTicket defines a portable ticket document and the lifecycle services for issuing, parsing, verifying, presenting, and redeeming tickets. Its common protocol supports event admission, queues, boarding, reservations, claims, access passes, and application-defined profiles.

> **Project status:** Phases 0–6 are delivered. Phase 7 is in progress. Its first adversarial regression batch was merged in [PR #27](https://github.com/Majikah/majik-ticket/pull/27) and [PR #28](https://github.com/Majikah/majik-ticket/pull/28) on December 23, 2026. The merged coverage addresses cross-event presentation, independent organizer trust, cross-ticket payload/proof substitution, missing scanner event context, holder-key mismatch, expiry tampering, and the bearer-ticket copy boundary. Operational CLI handlers, safe provider selection, metadata-refresh execution, broader fuzz/profile coverage, and release hardening remain open. This status is not a claim of independent security certification or complete MJKTIX V1 conformance.

## What the SDK provides

- A typed ticket domain model with separate authority, issuer, staff signer, holder, verifier, and redeemer responsibilities.
- MJKTIX V1 documents using canonical deterministic CBOR, strict version dispatch, bounded parsing, and an authenticated payload separated from replaceable display metadata.
- Multi-party issuance with mandatory authority and issuer proofs, policy-controlled staff signatures, optional or required holder acceptance, envelope sealing, and a separate authority finalization attestation.
- Offline consumer verification using independently provisioned trust, authenticated signer rosters, status/revocation evidence, authority context, holder identity, and application eligibility.
- Durable local redemption with an atomic file-backed reference store, signed receipts, idempotent retries, and checkpoint-aware restore.
- Phase 6 authority manifests, key transitions, issuer delegation, signed status/context chains, portable trust bundles, and transport-neutral receipt reconciliation.

## Important security boundaries

- **Parsing is not verification.** A parsed ticket remains untrusted until the verification service validates its proof bundle and independent trust inputs.
- **Verification is not redemption.** A valid result does not prove that a single-use or limited-use allowance remains.
- **Event identity is not scanner context.** An EventTicket's signed `eventId` identifies its intended event. The scanner must supply its expected event ID from independently trusted local configuration; missing required event context must not be treated as a pass.
- **Holder binding is key binding, not device binding.** A bound-holder ticket requires an authenticated presenter fingerprint. The same holder key can be used on more than one device.
- **Bearer tickets are copyable.** Disconnected scanners with separate local ledgers cannot guarantee globally unique redemption. Use an appropriately coordinated store, authenticated quota allocation, or later receipt reconciliation for the deployment's coordination model.
- **Expiry is an immutable signed claim.** An authority-context or schedule update cannot extend a ticket's signed `expiresAt`. In V1, issue a replacement ticket when the entitlement must extend beyond that boundary.
- **Trust is provisioned independently.** Public keys embedded in a ticket or trust bundle do not authenticate themselves. Root anchors and rollback checkpoints must be provisioned out of band.

## Package and runtime

The package manifest declares the npm package name `majik-ticket`, with version `1.0.0`, and Node.js `>=22.12.0` as its supported runtime. The root export is browser-safe; the `./node` export contains Node.js-specific storage adapters. The package registers the `mjktix` and `majik-ticket` executable names, but the CLI is still a routing shell: production command handlers and safe provider selection are Phase 7 work.

See [API reference](docs/API_REFERENCE.md) for package exports and service composition. Do not assume the package has been published to a registry merely because its manifest contains a version.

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
| [CLI guide](docs/CLI.md) | Registered command surface and the operational work still required. |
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
```

The package scripts are defined in `package.json`. The repository's detailed test and release gates are tracked in [CHECKLIST.md](CHECKLIST.md).

## Project principles

MajikTicket is a protocol and SDK, not a ticket marketplace, payment processor, identity provider, certificate authority, trusted clock, or cloud synchronization service. Event-specific workflows belong in a higher-level integration such as MajikEvent. MajikTicket exposes generic ports and does not depend on MajikEvent.

No command or API should report success until its underlying operation has completed and its result has been checked.
