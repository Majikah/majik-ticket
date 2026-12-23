# MajikTicket Threat Model

**Status:** This living threat model reflects the accepted Phase 0 baseline, implemented protocol services through Phase 6, and Phase 7 Batch 1 regression scenarios merged in PRs #27–#28. It is a design and implementation review aid, not a security audit, certification, or independent assessment.

## 1. Security objectives

MajikTicket is intended to provide:
- Authenticity of the ticket authority and ticket issuer.
- Detection of changes to ticket claims and signer policy.
- Enforcement of required authority, issuer, staff, and optional holder proofs.
- Exact algorithm-policy enforcement without silent downgrade.
- Bounded ticket validity and explicit usage limits.
- Local replay detection within a defined redemption-store scope.
- Safe parsing of untrusted CBOR documents.
- Clear reporting of offline trust / revocation freshness limitations.
- Exclusion of private and reusable secret material from ticket documents.

MajikTicket does not promise that a copied bearer ticket cannot be presented, that a compromised scanner will enforce policy, or that isolated offline scanners can coordinate a global redemption count.

## 2. Assets

| Asset | Security interest |
|---|---|
| Ticket-authority private key / handle | Prevent unauthorized authority-level ticket authorization and context updates. |
| Issuer and staff private keys | Prevent unauthorized issuance and approvals. |
| Event signer roster / manifest | Preserve authorized signer identity, role, algorithm policy, and delegation. |
| Ticket claims | Preserve ticket ID, event, profile, holder, validity, usage, and constraints. |
| Signature envelope and seal | Detect modification, missing proofs, substitution, and incomplete finalization. |
| Finalization attestation | Bind the exact sealed envelope to the ticket authority's authorization. |
| Event trust bundle | Prevent substitution of authority identity and stale / unauthorized delegation. |
| Redemption ledger | Prevent repeated / excessive use within its coordination scope. |
| Redemption receipts | Preserve auditable evidence of successful consumption. |
| Holder privacy | Avoid unnecessary identity data and leakage through ticket transport. |
| Parser resources | Protect verifier availability from malformed or oversized documents. |

## 3. Trust boundaries

1. **Event setup → verifier provisioning:** the authority key must be trusted independently of tickets presented later.
2. **Ticket authority → issuer / staff:** issuer and staff keys are trusted only through an authority-authenticated roster or equivalent delegated policy.
3. **Issuer → ticket recipient:** a distributed ticket is untrusted until parsed and verified.
4. **Holder → scanner:** the holder controls the presented bytes and may replay, copy, modify, or withhold context.
5. **Verifier → redemption store:** cryptographic verification is stateless; usage enforcement requires durable state and atomic operations.
6. **Offline device → synchronization system:** imported trust, revocation, and redemption data may be stale, duplicated, rolled back, or conflicting.
7. **SDK → cryptographic providers:** Majik Key and Majik Signature contracts and version compatibility must be checked at adapter boundaries.
8. **Verifier → host trust adapters:** a roster resolver, status resolver, holder resolver, and authority-context resolver return trust-bearing results. The host must authenticate those records against independent local trust; a malicious or incorrect adapter can cause false acceptance.

## 4. Adversaries and capabilities

Assume an adversary may:
- Copy, photograph, forward, replay, or modify a ticket.
- Construct arbitrary CBOR and JSON input.
- Embed their own public key and claim it belongs to an event or issuer.
- Omit required signers, reorder records, duplicate signer IDs, or substitute roles.
- Ask an unauthorized staff member to issue / approve a ticket.
- Attempt algorithm downgrade or partial hybrid verification.
- Present tickets before or after their validity window.
- Race two requests against one local redemption store.
- Restore stale backups or roll back local data.
- Present a ticket to a scanner with outdated trust / revocation information.
- Manipulate a device clock or compromise the scanner application.
- Attempt denial of service using oversized or deeply nested input.

The model does not assume that a consumer device, local clock, local database, or bearer ticket holder is inherently trustworthy.

## 5. Threats and mitigations

| Threat | Required mitigation | Residual risk |
|---|---|---|
| Fake authority identity | Independently provision the ticket-authority trust anchor; require its signature on every ticket. | Bad initial provisioning can trust the wrong event. |
| Ticket tampering | Sign the complete canonical security-relevant payload; verify the envelope, seal, and finalization attestation. | Compromised required signer keys can authorize malicious claims. |
| Issuer-only or staff-only forgery | Require both authority and issuer signatures; enforce additional staff policy. | Compromise of both mandatory signing paths may authorize fraud. |
| Unauthorized staff signing | Authenticate signer roster, role, scope, validity, and roster version under ticket authority. | An event administrator can intentionally authorize a malicious signer. |
| Signer-role substitution | Bind signer ID, role, purpose, and ticket digest; enforce uniqueness and no double-counting. | Incorrect application policy can still define poor approval rules. |
| Algorithm downgrade | Fix exact required algorithms before signing; verify every required component for each signer. | Unsupported algorithms can limit interoperability and availability. |
| Envelope substitution / seal recomputation | Require a separate authority finalization attestation over the exact sealed envelope digest. | Compromise of the authority key can create a new valid attestation. |
| Copied bearer ticket | Require a bound-holder policy when presenter identity matters, and use a durable redemption ledger for replay accounting. | A bearer ticket is intentionally copyable. A disconnected second device cannot know that another device has already accepted it; a device fingerprint is not a holder identity. |
| Stolen bound-holder ticket | Require holder acceptance where configured and compare the independently authenticated presenter fingerprint with the signed holder binding. | The SDK relies on the host to authenticate the presenter fingerprint. The holder key may be used from more than one device if the holder securely controls that key; the protocol does not bind to one physical phone. |
| Cross-event presentation | Keep `eventId` in the signed EventTicket profile claims and require the host eligibility evaluator to compare it with the independently selected event. | The generic SDK does not know which event a scanner is serving. A host that omits event-aware eligibility checks can accept a cryptographically authentic ticket for the wrong event. |
| Cross-ticket / cross-owner payload injection | Verify signatures against the canonical digest of the complete ticket payload and the exact trusted authority / issuer identities. | Claims transplanted from another valid ticket do not validate with the target ticket's proof bundle; if an attacker presents the other complete ticket, normal event and holder checks still apply. |
| Expiry extension by mutation | Bind `expiresAt` into the canonical signed payload and require signer-record validity to match the ticket expiry. | An altered expiry must fail signature / proof verification. A valid ticket still expires at the signed boundary; context updates cannot extend it. |
| Replay on one scanner | Atomic check-and-record keyed by ticket ID and usage policy. | Storage rollback or corruption can restore spent state. |
| Global replay across isolated scanners | Shared local state, pre-allocated per-scanner quotas, or synchronization. | No global uniqueness guarantee exists without coordination. |
| Expiry bypass | Mandatory signed absolute expiry; injected clock; explicit bounded skew. | Compromised or manipulated device clocks remain a limitation. |
| Stale revocation or event context | Signed status / context data with version and freshness metadata; report stale or missing state explicitly. | Offline verifiers cannot know about a revocation they have not received. |
| Malformed CBOR / resource exhaustion | Strict deterministic profile, size / depth / count limits, duplicate-key rejection, early bounds checks. | Implementation bugs remain possible; fuzzing is required. |
| Unknown-version reinterpretation | Strict protocol dispatch; unknown versions and critical fields fail closed. | Old clients may be unable to process newer legitimate tickets. |
| Secret leakage | Public-only ticket schema; provider handles for private operations; redacted logs. | Applications may leak secrets outside the SDK boundary. |
| Ticket / QR phishing | Display verified event and issuer context only after verification; show verification state clearly. | Users may ignore warnings or trust an unverified visual design. |

## 6. Key management and lifecycle risks

- Ticket-authority keys should be scoped to the relevant authority and held by Majik Key or another protected provider. EventTicket uses a dedicated event-owner key for this authority role.
- A key handle is not a key export. Ticket documents must never contain private keys, seeds, mnemonics, recovery phrases, passphrases, or unlocked exports.
- Staff keys must be enrolled and authorized by the ticket authority. Removing a staff member requires a new authenticated roster / policy version.
- Event key rotation must include an authenticated transition from a previously trusted key or require a new out-of-band trust setup.
- Key compromise procedures must define suspension, replacement, and status distribution. Offline verifiers remain exposed until they receive updated trusted state.
- Signature algorithms and their identifiers must come from the supported Majik Signature registry. Do not infer algorithm support from untrusted ticket fields.

### Identifier and digest risks

| Threat | Required mitigation | Residual risk |
|---|---|---|
| UUIDv4 collision or predictability | Generate eventId and ticketId with a CSPRNG-backed UUIDv4 implementation; validate version / variant and detect duplicate database records rather than overwriting. | UUIDv4 collisions are negligibly likely at normal scale, not mathematically impossible; weak random sources increase risk. |
| Event identity change during key rotation | Store eventId independently of authority keys and preserve it across authenticated operational-key transitions. | A compromised authority may still publish misleading event context under its trusted identity. |
| Signature-derived ticket ID | Generate ticketId before signing and include it in the signed payload; keep signature / envelope digests separate. | Incorrect application code could still conflate identifier and digest types unless types are enforced. |
| Digest algorithm downgrade or confusion | Reuse `MajikHash`, persist its explicit algorithm ID, enforce a protocol / policy allowlist, and fail closed on unknown or disallowed algorithms. | Unsupported algorithms can reduce interoperability until clients are upgraded. |
| Cross-domain digest substitution | Hash canonical inputs with purpose- and version-specific domain separation; test each digest scope. | Canonicalization or framing bugs remain possible until independently reviewed. |
| Fingerprint format confusion | Keep the current `MajikKey.fingerprint` (SHA-256/X25519 account fingerprint) distinct from MJKTIX `MajikHash` fingerprints. | Integrators may still map similarly named fields incorrectly without typed APIs. |
| Post-quantum overclaim | Document that hashing a classical public key does not make its key or signature scheme post-quantum secure. | Deployers may misread hash agility as a substitute for algorithm selection. |

See the normative [MJKTIX specification](../MJKTIX_SPEC.md), §§5.1, 7.8, 9.5–9.6, and 15, for identifier distinctions, exact encoding targets, and conformance vectors.

## 7. Offline time and redemption assumptions

A signed timestamp does not make a verifier's wall clock trustworthy. The Phase 4 service accepts an injected clock and an explicit skew tolerance capped at five minutes, but deployments must protect or monitor device time where ticket expiry matters. Verification time comes from the injected ClockProvider rather than a per-request timestamp.

The core verifier itself performs no network requests. That does not make arbitrary resolver implementations offline or trustworthy: deployments must back authority, roster, status, holder, and authority-context resolvers with locally provisioned and authenticated data. Missing or expired status evidence is indeterminate; it is never interpreted as active. A valid result still does not establish that the ticket has not already been redeemed.

A local redemption ledger can enforce one-time and limited use only within its coordination boundary. The reference `FileRedemptionStore` serializes cooperating processes on the same host/local filesystem using an exclusive lock file and atomic replacement write; arbitrary network shares and multi-host use are unsupported. Two offline scanners with separate stores can both accept the same copied ticket. The product must not describe this as globally single-use.

The ledger's SHA3-512 hash chain detects altered records, broken links, invalid ordinals, and malformed snapshots, but cannot detect restoration of a complete older, internally valid snapshot without an independently retained checkpoint. The operator must retain `RedemptionLedgerCheckpoint` outside the ledger and use it during explicit restore. A corrupt or inaccessible existing ledger is never silently reset or overwritten; it must be quarantined before recovery. Stale lock reclamation is explicit and only allowed after proving the same-host owner process is absent.

## 8. Privacy and logging

- Prefer opaque ticket, event, issuer, and holder identifiers.
- Avoid placing unnecessary names, emails, phone numbers, or itinerary details in QR-readable ticket data.
- Store only the data required for verification, audit, and the selected profile.
- Do not log private-key references in a way that exposes provider secrets; never log private key bytes or passphrases.
- Treat ticket contents and redemption receipts as potentially sensitive personal or operational data.
- Define retention, export, and deletion behavior for local ledgers and synchronization systems before production use.

## 9. Authority updates, rescheduling, and amendment threats

| Threat | Required mitigation | Residual risk |
|---|---|---|
| Forged event reschedule | Require a schedule amendment signed by the independently trusted event authority; enforce the event's authenticated staff policy. | A compromised authority key can authorize a false schedule. |
| Schedule rollback | Require monotonically increasing revisions, predecessor revision and digest links, and a trusted checkpoint / high-water mark where available. | A first-time offline verifier without a fresh checkpoint may not know that a newer update exists. |
| Schedule fork or missing amendment | Validate the complete chain or a trusted checkpoint; report forks, gaps, and incomplete history as invalid / stale rather than choosing one silently. | Offline devices may be unable to resolve a conflict until updated. |
| Stale offline schedule | Return update freshness and last-known revision in verification results; require operational distribution to scanners before admission. | A disconnected scanner cannot learn of an update it has not received. |
| Event update used to extend ticket expiry | Treat event schedule context and ticket validity as separate authorities; never allow an event amendment to override the ticket's signed expiresAt. | Tickets whose expiry predates the new schedule need replacement under the initial V1 policy. |
| Ticket-amendment substitution | If introduced, bind each separate amendment to ticket ID, exact base digest, sequence, predecessor digest, allowed fields, and authority signature. | Incorrectly broad allowlists could expand entitlements; archival signature semantics may constrain expiry extension. |
| In-place signature append / reseal | Keep the finalized ticket immutable; reject unexpected proof-bundle changes and verify the exact finalization attestation. | Application-level copies may still confuse users unless update status is shown clearly. |


### Phase 6 authority and synchronization controls

- A trust bundle cannot bootstrap its own root: the trust anchor and any rollback checkpoint must be retained independently.
- Manifest revisions must be contiguous and predecessor-linked. A missing revision, fork, or checkpoint rollback fails closed.
- A scheduled authority-key rotation requires a proof of possession signed by the replacement key. A compromised root cannot authorize its own recovery; the replacement anchor must be reprovisioned out of band.
- Historical tickets resolve the exact manifest/roster revision they pinned. Issuer-role proofs are additionally checked against the `ticket.issue` delegation in that revision at the ticket's signed issuance time.
- Revocation snapshots are cumulative and immutable. Context updates are separately scoped and cannot extend the ticket's signed expiry.
- Metadata origin allowlisting is not sufficient by itself to prevent SSRF or DNS rebinding. Any future fetch adapter must validate each redirect and resolved destination, reject loopback/private/link-local/reserved ranges, cap response sizes and timeouts, and avoid credential forwarding.
- Receipt sync is conflict-aware but transport-neutral. A transport must authenticate peers, protect data in transit, scope each exchange to authorized authorities, and reject replayed/oversized batches. Two disconnected local ledgers still cannot enforce a global quota without an explicit coordination or quota-allocation mechanism.
- Manifest retention fields are signed operational policy requests. The host's ledger/audit implementation remains responsible for retention, deletion, legal holds, and access controls.

## 10. Security review gates

Before V1 is frozen, review:
- Event-key provisioning, delegation, rotation, compromise, and recovery.
- Exact role and signer-policy semantics.
- Majik Signature V2 envelope, seal, signature expiration, and finalization-attestation contracts.
- Canonicalization and deterministic-CBOR parser behavior.
- Expiry and clock-skew semantics.
- Local ledger atomicity, rollback checkpoints, stale-lock recovery, receipt signing/trust, and concurrent redemption.
- Offline revocation freshness and synchronization conflicts.
- Fuzzing and adversarial test coverage.

This document is not a substitute for independent cryptographic review, secure implementation review, or deployment-specific threat analysis.


## 11. Phase 7 event and holder presentation threats

| Threat | Required mitigation | Residual risk |
|---|---|---|
| Ticket presented at a different event | Compare the signed event-entry `eventId` with the event ID independently configured on the scanner through `TicketEligibilityEvaluator`. Missing expected event context must not become authorized. | A scanner configured with the wrong event ID or a malicious eligibility adapter can still misroute an otherwise authentic ticket. |
| Ticket from another organizer | Provision each accepted organizer's root authority independently and resolve the ticket authority against that trust domain before accepting its signer proofs. | An operator who intentionally trusts the wrong organizer can authorize the wrong trust domain. |
| Payload or proof grafting | Rebuild the canonical payload digest and verify purpose-bound signer records, envelope seal, and authority finalization attestation for the exact ticket data. | A compromised authority/issuer key can create a new valid ticket; a genuine ticket remains valid only for its own signed event and authority context. |
| Stolen holder-bound ticket or device | Bind the ticket to a holder/device public-key fingerprint and obtain that fingerprint from an authenticated presenter challenge or trusted device identity. Reject mismatches. | Theft, export, or cloning of the holder private key can reproduce a valid presenter identity; a compromised scanner may bypass the check. |
| Stolen bearer-ticket copy | Explain that bearer ticket bytes are copyable. Use holder binding for presenter restriction and a shared/appropriately coordinated redemption store or receipt synchronization for duplicate-use enforcement. | Independent disconnected scanners can both verify and redeem copies before coordination; the core does not provide anti-screenshot or global offline single-use. |
| Expiry extension by mutation or injection | Keep `expiresAt` in the signed canonical payload and bind cryptographic record `validUntil` values to that boundary. Any extension requires fresh authority/issuer proofs. | A verifier with an untrusted clock can mis-evaluate time; protect or monitor the injected ClockProvider. |

An `eventId` inside a valid ticket proves which event the authority signed the ticket for. It does not identify the event currently being scanned. The scanner's expected event identity must come from its own authenticated configuration, not from the presented document. The merged Phase 7 tests also assert that a missing expected event identity is `indeterminate`, and that a foreign organizer's ticket is `untrusted` when that organizer's root is not provisioned in the scanner's trust domain.
