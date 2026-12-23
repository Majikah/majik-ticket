# Phase 6 — Authority Trust Lifecycle and Optional Synchronization

**Status:** Complete — the Phase 6 core implementation was merged in PR #26 on 2026-12-23. Concrete authenticated transports, protected key backup, and retention enforcement remain host/deployment integrations.

## 1. Goal

Make authority trust independently provisionable, cryptographically verifiable, revisioned, and usable offline. Add explicit key rotation, issuer delegation, status/context updates, and conflict-aware redemption receipt exchange without introducing a required network service.

## 2. Implemented authority records

The V1 authority-record layer defines deterministic-CBOR codecs and domain-separated signature transcripts for:

- **Authority manifest:** authority ID, revision and predecessor digest, issue/freshness times, active signer and X25519 authority identity, authenticated signer roster, issuer delegations, exact HTTPS metadata origins, and signed freshness/retention policy.
- **Trust anchor:** out-of-band root signer and authority public identity, provision time, minimum revision, and optional pinned first-manifest digest. It is never carried as trusted content inside the bundle.
- **Key transition:** future `effectiveAt`, replacement authority signer/identity, and proof of possession from the new key. After the transition is effective, the next manifest must be signed by the replacement key.
- **Ticket status:** cumulative revocation snapshots. A later snapshot must preserve each previous ticket revocation entry, including its timestamp and reason.
- **Authority context:** profile-scoped, revisioned updates with `active` or `cancelled` state and effective/freshness timestamps. This does not rewrite tickets or extend signed ticket expiry.
- **Portable trust bundle:** manifests, status snapshots, and context updates encoded together. The trust anchor/checkpoint remain separately provisioned.

The authority record signature purposes are distinct from ticket issuance and redemption receipt purposes. The Majik Key adapter signs records using the configured key handle. The public-only verifier checks signer descriptors that have already been authenticated by the trust chain; an offline scanner does not require the authority private key.

## 3. Trust and issuer lifecycle

`AuthorityTrustService` validates root identity, manifest continuity, signature metadata, predecessor digests, replacement-key proof of possession, independent checkpoints, status/context revision chains, and freshness. Resolver lookups accept the exact roster revision pinned by a ticket so historical tickets do not silently switch to the newest signer keys.

Issuer-role signatures require a manifest delegation for the ticket issuer, signer, and `ticket.issue` scope. Authorization is evaluated at the ticket's signed `issuedAt` against the manifest/roster revision referenced by that ticket. Current issuer authorization can also be queried separately for issuance workflows.

A compromised root cannot issue its own recovery trust record. Operators must provision a replacement root signer/authority identity and monotonic checkpoint out of band. Key generation and protected backup remain within Majik Key or the deployment's HSM/KMS/provider. Private keys, seeds, mnemonics, and recovery phrases are never included in manifests or bundles.

## 4. Context, revocation, metadata, and expiry

Status revocation, authority-context cancellation, and redemption are separate state machines. Revocation is terminal within the signed status chain. Context updates are effective only at/after their signed effective time and report stale/missing/incomplete states explicitly.

V1 does not add a standalone ticket-expiry amendment. If a schedule moves past the original signed `expiresAt`, issue a replacement ticket and link it at the application layer. Context changes cannot override ticket validity.

Metadata refresh origins are allowlisted as exact HTTPS origins inside an authenticated manifest. This is an authorization input, not a complete network-safety solution. A refresh provider must enforce redirect and DNS/IP checks, reject loopback/private/link-local/reserved targets, avoid credential forwarding, and bound time, content type, and response size. No metadata network fetcher is included in this phase.

## 5. Redemption synchronization

The Phase 5 file store now enumerates committed receipt bytes. `reconcileRedemptionReceipts()` verifies each receipt and its binding to the originating finalized ticket through injected callbacks, collapses byte-identical duplicates, and reports redemption-ID collisions, ordinal collisions/gaps, ticket-digest mismatch, usage-policy mismatch, and validity mismatch. It never chooses a last-write-wins winner.

`RedemptionSyncService` exchanges receipts through `RedemptionSyncTransport`, validates the authority scope and batch bounds, reconciles before import, imports in ticket/ordinal order, and pushes local receipts in bounded batches. The transport remains an application adapter. This PR does not create a cloud endpoint, LAN discovery/authentication protocol, global quota allocator, or cross-host transaction manager.

## 6. Audit, privacy, and retention

The manifest signs minimum requested retention periods for audit and redemption receipt data. The core SDK does not persist an independent audit log or delete records automatically. Storage operators must implement their retention schedule, access controls, legal holds, export/backup, and deletion policy. Do not log private key material, full holder data, or unnecessary ticket claims.

## 7. Validation and exit criteria

Implementation and focused tests are included for deterministic-CBOR trust-bundle round trips, root-pinned resolver behavior, revocation/context resolution, receipt deduplication, and conflict reporting.

The maintainer validated and merged the Phase 6 core implementation in PR #26. Its core exit criteria are satisfied; concrete transport providers, protected key backup, and storage retention remain deployment-specific integrations.

Validation commands used before merge:

```powershell
npm run typecheck
npm test
npm run build
```

Phase 6 is closed. Optional authenticated transport providers, protected key backup, and retention enforcement remain deployment integrations. The optional metadata network fetcher remains a Phase 7 task.

