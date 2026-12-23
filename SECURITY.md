# Security Policy

MajikTicket handles signed ticket claims, authority trust, admission decisions, and redemption evidence. A flaw in an integration can allow forged or misdirected admission, stale authorization, duplicate use, or loss of audit evidence. Treat the SDK and every application-provided adapter as part of one security boundary.

## Reporting a vulnerability

Please do not publish an unpatched vulnerability in a public issue or pull request.

Use GitHub's private vulnerability reporting for this repository:

- [Report a vulnerability privately](https://github.com/Majikah/majik-ticket/security/advisories/new)

Include the affected version or commit, the relevant configuration, a clear impact description, and steps to reproduce. Do not attach real recovery phrases, private keys, attendee records, production ticket files, or other personal data. If private reporting is not available, contact the repository maintainers through a private channel rather than disclosing the issue publicly.

The maintainers will assess the report, coordinate a fix, and agree on disclosure timing with the reporter. This document does not promise a response time or a particular severity classification.

## Supported security scope

Security reports are especially relevant to:

- MJKTIX parsing, deterministic CBOR encoding, strict JSON handling, canonical digests, and version dispatch.
- Signature-envelope validation, signer-role separation, policy commitments, proof collection, envelope sealing, and finalization attestations.
- Authority manifests, key transitions, issuer delegation, signer rosters, ticket-status updates, context updates, and rollback checkpoints.
- Verification results, holder binding, eligibility evaluation, and fail-closed handling of missing or stale evidence.
- Redemption atomicity, receipt signing, exact retries, ledger integrity, and synchronization validation.
- CLI input validation, local provider loading, key-reference handling, file permissions, and safe session handling.
- Node metadata refresh, including origin authorization, redirects, DNS resolution, response limits, and unsafe network destinations.

A deployment can still be insecure because of application code, key custody, host configuration, scanner permissions, stale data, or an unsafe adapter even when the SDK behaves as designed.

## Security model and integration responsibilities

### Signatures and trust

A parsed ticket is untrusted. Verification must rebuild the canonical signed payload and validate the complete proof bundle with public keys obtained from independently trusted authority data.

Never trust a signer public key simply because it appears in a ticket, proof, metadata object, or downloaded trust bundle. Provision the authority root signer and root authority identity independently. Validate the signed manifest chain and retain a monotonic checkpoint outside the replaceable trust bundle to detect rollback.

Authority and issuer proofs are distinct and mandatory. Staff signatures satisfy only the staff policy; they never replace the authority or issuer. Signer identities, roles, key IDs, public-key fingerprints, and algorithm capabilities must match the authenticated roster and the signing provider.

### Freshness and offline verification

The verifier requires authority trust, an authenticated roster, and ticket-status evidence. Missing or stale evidence must remain indeterminate. Applications must not treat indeterminate as valid or allow entry because a scanner is offline.

An offline scanner can only act on the most recent authenticated data provisioned to it. Protect local trust, status, context, and checkpoint storage against tampering and rollback. Define an update process that refreshes and authenticates these records before their signed freshness limits expire.

### Event admission and holder identity

An event ticket's signed event ID identifies the intended event. The scanner must compare it with the event ID configured for that gate from an authenticated source. Never use the presented ticket's own event ID as the expected value.

A bearer ticket is possession-based and can be copied. A bound-holder ticket ties the ticket to a public-key identity, not to one physical device. The application must authenticate the presenter and provide the verified public-key fingerprint during verification. A copied key can still be used elsewhere.

### Verification and redemption

A valid verification result is not proof that a ticket has not already been used. Redemption must be a separate atomic operation against a durable store.

For retries, persist and reuse the exact redemption attempt ID and timestamp. Do not create a new attempt after an uncertain store response until the previous attempt has been resolved. The store must return the prior receipt for an exact retry and reject reuse with altered request content.

A local file ledger provides same-host atomicity only. The SDK also provides receipt-history reconciliation and a transport-neutral synchronization service, but the application must supply peer authentication, channel protection, authorization, durable cursors, and conflict handling. Synchronizing already-committed receipts does not prevent two disconnected scanners from accepting the same use concurrently and does not provide global single-use guarantees. For global enforcement, use a shared atomic transaction service or authenticated quota allocation. A hash chain alone does not detect restoration of an older valid snapshot; retain its checkpoint independently.

### Ticket fields and expiry

The outer display metadata is unsigned and is not included in the authenticated ticket payload. Do not base admission, payment, entitlement, or cancellation decisions on display metadata.

Metadata refresh is opt-in. A metadata URL carried by an untrusted ticket is only a hint; it is not an authenticated origin. The refresh service requires a trusted origin resolver, manual redirect checks, HTTPS, bounded responses, and a safe Node transport. Do not allowlist an origin that also exposes administrative or write endpoints.

Expiry is an immutable signed claim. A schedule or authority-context update cannot extend a ticket beyond its signed expiry. Issue a replacement ticket when the valid access period needs to change.

### Issuance sessions and CLI providers

A resumable issuance session contains ticket claims and public proof evidence, not private signing keys. It is still sensitive operational state: copying a session can create competing finalization attempts for the same ticket ID. Keep one authoritative session copy and enforce ticket-ID uniqueness in the issuing application.

The CLI provider module is trusted executable code. It resolves opaque key references and configures signer, trust, storage, and authenticated scanner context. Never pass private-key bytes, seeds, mnemonic phrases, recovery phrases, or passphrases as command-line arguments.

## Algorithm and assurance claims

MajikTicket delegates signing and key handling to Majik Key and Majik Signature. The protocol requires the algorithm set declared in the ticket policy; it does not silently fall back to a weaker algorithm set.

The presence of a post-quantum algorithm identifier is not a claim that the complete deployment is certified, independently audited, or immune to implementation and operational weaknesses. Review the exact dependency versions, supported algorithms, key storage, and deployment environment before production use.

## Deployment checklist

- [ ] Authority root identity and initial trust data are provisioned independently of tickets.
- [ ] Signed manifests, signer rosters, status updates, context updates, and key transitions are authenticated before use.
- [ ] A rollback checkpoint is stored separately from replaceable trust bundles.
- [ ] The scanner's expected event ID and gate/resource context come from trusted application configuration.
- [ ] Missing, stale, invalid, or indeterminate verification results deny admission.
- [ ] Holder identity is authenticated independently when bound-holder tickets are used.
- [ ] Redemption uses an atomic store with an explicit coordination scope.
- [ ] Exact redemption attempts are persisted and reused for retries.
- [ ] Signing keys, recovery phrases, CLI provider modules, and pending issuance sessions are protected.
- [ ] Metadata refresh is explicitly enabled and constrained to trusted, dedicated read-only origins.
- [ ] Local ledger backups are paired with independently retained checkpoints.
- [ ] Production behavior has been reviewed and tested for the actual device, network, and operational model.

## Scope and non-claims

MajikTicket is not a certificate authority, hosted trust service, ticket marketplace, payment processor, identity proofing service, trusted timestamp authority, or globally coordinated redemption network. The SDK does not make an integration secure automatically. This policy is not a security certification or a guarantee that every deployment has been independently audited.
