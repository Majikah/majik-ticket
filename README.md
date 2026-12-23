# MajikTicket

**A CBOR-first, offline-first ticketing protocol and TypeScript SDK for cryptographically verifiable tickets.**

MajikTicket defines a portable ticket document and the lifecycle services for issuing, parsing, verifying, presenting, and redeeming tickets. Its common protocol supports event admission, queues, boarding, reservations, claims, access passes, and application-defined profiles.

> **Project status:** Phases 0–6 are delivered. Phase 7 security-boundary coverage is merged in [PR #27](https://github.com/Majikah/majik-ticket/pull/27) and [PR #28](https://github.com/Majikah/majik-ticket/pull/28); the initial SDK-backed CLI and package gate in [PR #30](https://github.com/Majikah/majik-ticket/pull/30); and the explicit metadata-refresh service and Node HTTPS provider in [PR #31](https://github.com/Majikah/majik-ticket/pull/31). The consolidated Phase 7 implementation adds resumable multi-party issuance, local ledger diagnostics/export, structural authority-bundle inspection, all-profile lifecycle round-trips, and a bounded malformed-CBOR mutation corpus. Phase 7 remains in progress: live HTTPS/DNS-rebinding integration tests, production host-provider configuration, authority-trust import/checkpoint workflows, expanded fuzz/adversarial coverage, and release validation remain open. These changes do not constitute an independent security certification or frozen MJKTIX V1 conformance.

## What the SDK provides

- A typed ticket domain model with separate authority, issuer, staff signer, holder, verifier, and redeemer responsibilities.
- Flat root-orchestrator shortcuts for creating and beginning issuance of event, queue, boarding-pass, reservation, claim, and access-pass tickets, including in-person, online, and hybrid event attendance.
- Event-entry@1 signed attendance modes, multi-day/session access, party size, seat assignments, and unified included/giveaway/paid-add-on entitlements. Scoped redemption is a separate follow-on.
- MJKTIX V1 documents using canonical deterministic CBOR, strict version dispatch, bounded parsing, and an authenticated payload separated from replaceable display metadata.
- Multi-party issuance with mandatory authority and issuer proofs, policy-controlled staff signatures, optional or required holder acceptance, envelope sealing, and a separate authority finalization attestation.
- Offline consumer verification using independently provisioned trust, authenticated signer rosters, status/revocation evidence, authority context, holder identity, and application eligibility.
- Durable local redemption with an atomic file-backed reference store, signed receipts, idempotent retries, and checkpoint-aware restore.
- Phase 6 authority manifests, key transitions, issuer delegation, signed status/context chains, portable trust bundles, and transport-neutral receipt reconciliation.
- A Node.js CLI that delegates supported operations to the same public services as TypeScript applications.
- An explicit, opt-in metadata refresh service plus a Node-only GET transport with DNS pinning and bounded HTTPS response handling; the original local ticket snapshot is preserved when refresh fails.

## Quick profile creation

The root `MajikTicket` façade exposes profile-specific helpers so applications do not need to repeat a built-in profile descriptor:

```ts
const eventDraft = sdk.createOnlineEventDraft({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-04-02T23:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy,
  profileData: {
    eventId,
    scheduleRevisionAtIssue: 1,
    access: {
      mode: "dates",
      timeZone: "Asia/Manila",
      dates: ["2027-04-01"],
    },
    partySize: 1,
  },
});

// This starts issuance and returns a PendingTicket, not a finalized document.
const pending = await sdk.issueQueue({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-04-02T23:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy,
  profileData: { queueId, serviceId },
});

// Collect any outstanding required signatures, then finalize explicitly.
const finalized = await sdk.issuer.finalize(pending);
```

Available draft/issuance pairs are `createEventDraft()/issueEvent()`, `createQueueDraft()/issueQueue()`, `createBoardingPassDraft()/issueBoardingPass()`, `createReservationDraft()/issueReservation()`, `createClaimDraft()/issueClaim()`, and `createAccessPassDraft()/issueAccessPass()`. Event attendance shortcuts are `createInPersonEventDraft()/issueInPersonEvent()`, `createOnlineEventDraft()/issueOnlineEvent()`, and `createHybridEventDraft()/issueHybridEvent()`.

The attendance-format helpers require complete signed event entitlements and set `profileData.attendanceMode` themselves. They do not infer it from `metadata.venue` or insert a venue value. Online attendance does not include a meeting URL or join credential. Event categories, scheduling, inventory, payment settlement, and join authorization remain MajikEvent responsibilities.

## Important security boundaries

- **Parsing is not verification.** A parsed ticket remains untrusted until the verification service validates its proof bundle and independent trust inputs.
- **Verification is not redemption.** A valid result does not prove that a single-use or limited-use allowance remains.
- **Event identity is not scanner context.** An EventTicket's signed `eventId` identifies its intended event. The scanner must supply its expected event ID from independently trusted local configuration; missing required event context must not be treated as a pass.
- **Holder binding is key binding, not device binding.** A bound-holder ticket requires an authenticated presenter fingerprint. The same holder key can be used on more than one device.
- **Bearer tickets are copyable.** Disconnected scanners with separate local ledgers cannot guarantee globally unique redemption. Use an appropriately coordinated store, authenticated quota allocation, or later receipt reconciliation for the deployment's coordination model.
- **Expiry is an immutable signed claim.** An authority-context or schedule update cannot extend a ticket's signed `expiresAt`. In V1, issue a replacement ticket when the entitlement must extend beyond that boundary.
- **Trust is provisioned independently.** Public keys embedded in a ticket or trust bundle do not authenticate themselves. Root anchors and rollback checkpoints must be provisioned out of band.
- **CLI provider modules are trusted code.** They resolve local key references and provide independently authenticated scanner/holder context. Never supply private-key bytes, seeds, mnemonics, recovery phrases, or passphrases as CLI arguments.
- **Issuance sessions are copyable evidence files.** They contain no private signing material, but cloning one can create competing finalization attempts for the same ticket ID. Protect one authoritative session location and enforce ticket-ID uniqueness in the host issuance store.

## Package and runtime

The package manifest declares the npm package name `majik-ticket`, version `1.0.0`, and Node.js `>=22.12.0`. The root export is browser-safe; the `./node` export contains Node.js-specific storage and transport adapters. The package registers `mjktix` as its primary executable and `majik-ticket` as an alias to the same entry point.

The CLI supports draft validation, one-shot or resumable issuance (`issue`, `cosign`, `finalize`), explicitly unverified inspection, service-backed verification, verify-then-redeem with a persisted retry attempt, local ledger inspection/export, and structural authority-trust bundle inspection. Resumable sessions contain only public proof evidence and draft claims; restoring one re-resolves current authority/roster trust and re-verifies each stored signature. Trust-bundle inspection is structural only (`trustState: unverified`); root provisioning and checkpointed trust import remain deployment responsibilities. See the [CLI guide](docs/CLI.md) and [API reference](docs/API_REFERENCE.md).

Do not assume the package has been published to a registry merely because its manifest contains a version.

## Documentation

| Document | Purpose |
| --- | --- |
| [MJKTIX specification](MJKTIX_SPEC.md) | Normative protocol, authenticated payload, proof model, JSON/CBOR encoding, identity, versioning, and conformance requirements. |
| [API reference](docs/API_REFERENCE.md) | Implemented public API, resolver contracts, authority trust, metadata refresh, and redemption services. |
| [Architecture](docs/ARCHITECTURE.md) | Module boundaries, dependencies, service responsibilities, and adapter design. |
| [Ticket lifecycle](docs/TICKET_LIFECYCLE.md) | Issuance, holder acceptance, finalization, presentation, verification, and redemption. |
| [Offline verification guide](docs/OFFLINE_VERIFICATION.md) | Host-side trust, identity, clock, context, and eligibility integration. |
| [Authority updates](docs/AUTHORITY_UPDATES.md) | Signed context updates, rescheduling, cancellation, revocation, replacement, and future amendments. |
| [Display metadata](docs/DISPLAY_METADATA.md) | Typed metadata, exact V1 JSON/CBOR representations, validation, and safe refresh boundaries. |
| [CLI guide](docs/CLI.md) | Provider composition, commands, output/exit contracts, and operational limitations. |
| [Threat model](docs/THREAT_MODEL.md) | Threats, trust boundaries, mitigations, and explicit non-claims. |
| [Implementation history](docs/IMPLEMENTATION_HISTORY.md) | Accepted design decisions and completed-phase delivery history. |
| [Phase 7 plan](docs/PHASE_7_PLAN.md) | Active CLI, integration, adversarial-testing, and release-hardening work. |
| [Roadmap](ROADMAP.md) | Phase-level status and remaining milestones. |
| [Development checklist](CHECKLIST.md) | Implementation gates and the consolidated automated-test coverage map. |
| [Contributing](CONTRIBUTING.md) | Contribution, documentation, security, and validation expectations.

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
