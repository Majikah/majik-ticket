# Changelog

All notable changes to MajikTicket are documented here. The format follows Keep a Changelog, and package versions follow Semantic Versioning.

## [Unreleased]

### Fixed

- Pass the exact ticket-pinned signer roster and proof authorization context to `TrustResolver.resolveSigner()`, including role, principal, the issuer's `ticket.issue` scope, and the frozen ticket issuance timestamp. This preserves historical roster selection and lets authority trust validate delegated issuers at the ticket's actual issue time.

## [1.0.0] - 2026-12-23

First major release of the scoped `@majikah/majik-ticket` package and the MJKTIX V1 reference SDK.

### Added

- Versioned MJKTIX V1 ticket documents with deterministic CBOR, strict version dispatch, bounded parsing, canonical payloads, digests, and JSON authoring/inspection.
- Authority and issuer signing, staff co-signing, bound-holder acceptance, immutable finalized documents, and resumable public-evidence issuance sessions.
- Built-in `event-entry@1` entitlement support plus queue, boarding, reservation, claim, and access-pass profiles.
- Consumer verification, authority manifests, signer-roster commitments, issuer delegations, key-transition proofs, signed ticket-status updates, authority-context updates, and trust-bundle validation.
- Durable same-host file redemption with atomic use allocation, signed receipts, exact retries, ledger checkpoints, receipt import, history reconciliation, and transport-neutral synchronization.
- Node HTTPS metadata refresh with bounded responses, DNS/IP filtering, pinned connections, TLS identity checks, manual redirects, cancellation, and live HTTPS integration coverage.
- The `mjktix` / `majik-ticket` CLI, public API documentation, installation guide, security policy, and MajikEvent integration guide.

### Security and compatibility boundaries

- Parsing, verification, eligibility, and redemption remain distinct operations.
- Root trust anchors and anti-rollback checkpoints are provisioned outside replaceable ticket/trust-bundle files.
- File-backed redemption provides same-host local atomicity, not global coordination across disconnected devices.
- Date/session access and inclusion schedules are signed claims; per-date, per-session, and per-inclusion consumption remains application-owned.
- The package requires Node.js `>=22.12.0` for the declared Node/CLI runtime.

[1.0.0]: https://github.com/Majikah/majik-ticket/releases/tag/v1.0.0