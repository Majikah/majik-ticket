# Offline Verification Integration Guide

## What the SDK verifies

Construct MajikTicketVerificationService and inject it through MajikTicketVerifier. The service accepts a parsed, finalized MJKTIX V1 document and performs no network access itself. The package import name is `majik-ticket`, as declared in `package.json`. It rebuilds the signed canonical payload and digest, verifies each Majik Signature V2 signer record against independently resolved public keys, validates the envelope seal and authority finalization attestation, and then evaluates time, cached status, referenced authority context, holder binding, and caller eligibility.

A successful result means the ticket is cryptographically authentic and eligible at the verification instant according to configured local evidence. It does not mean the ticket has not already been redeemed.

## Minimal composition

    import { MajikTicket, MajikTicketVerifier, MajikTicketVerificationService } from "majik-ticket";

    const verifier = new MajikTicketVerificationService({
      trustResolver,
      rosterResolver,
      statusResolver,
      holderSignerResolver,
      authorityContextResolver,
      eligibilityEvaluator,
      clock,
      clockSkewToleranceMs: 30_000,
    });

    const sdk = new MajikTicket({ verifier: new MajikTicketVerifier(verifier) });
    const document = sdk.parse(ticketBytes); // still unverified
    const result = await sdk.verifier.verify(document, {
      profileContext: { gateId: "main-gate" },
      holderPublicKeyFingerprint: authenticatedPresenterFingerprint,
    });

The resolver variables are application-owned implementations. The SDK does not provide a production root trust store or signed status-feed importer.

## Resolver contracts

### Authority and signer trust

TrustResolver must resolve the authority and every authority / issuer / staff signer from a source independent of the presented ticket. A key embedded in a ticket is never a trust anchor. The signer identity must bind the signer ID, role, key ID, public-key fingerprint, supported algorithms, and exact verification keys.

### Authenticated authority roster

AuthoritySignerRosterResolver must return the exact roster version and digest pinned by the ticket only after the host has authenticated the roster signature and its authority key-transition chain against local trust. The SDK recomputes the canonical roster digest, checks the authority / version / digest binding, validates roster bounds and group membership, and uses it to check signer authorization. Returning authenticated without this host-side verification creates a trust bypass.

### Ticket status and revocation

TicketStatusResolver is required. It must authenticate status evidence against independent authority trust and return:
- active only when the authenticated cache establishes active status through the current verification time;
- revoked only when current authenticated revocation evidence applies to this authority and ticket;
- missing / stale when there is no sufficiently current local evidence;
- invalid when status evidence fails the host's authentication or structural checks.

The SDK never interprets absence of a record as active. Stale or missing status returns indeterminate.

### Holder identity

For a bound-holder ticket, configure HolderSignerResolver to resolve the holder public identity independently from staff / issuer roster trust. Verification context must also include the authenticated presenter's public-key fingerprint. A mismatch is ineligible; missing presenter identity or local identity data is indeterminate. A deployment may use a device key as the holder key, but this cannot protect against private-key theft or cloning. A bearer ticket has no presenter-key proof: copying its bytes to another disconnected device does not invalidate its signatures, so both devices may independently verify it. Use holder binding to restrict the presenter and a shared/appropriately coordinated redemption store or later receipt synchronization for duplicate-use enforcement.

### Authority context and eligibility

When a ticket pins AuthorityContextReference, configure AuthorityContextResolver to authenticate the append-only successor chain. Return current only after validating every required predecessor / digest / signature link and checking that no fork invalidates the selected revision. The SDK maps stale, missing, incomplete, and unavailable data to indeterminate, and forked / invalid to invalid verification.

TicketEligibilityEvaluator owns application-specific meaning. It receives the ticket, verification time, caller context, and independently resolved authority context. For `event-entry`, compare signed `ticket.profileData.eventId` with an expected event ID supplied by the scanner's authenticated configuration (for example, `profileContext: { expectedEventId }`). Never take the expected event ID from the presented ticket. A mismatch is denied/ineligible; missing event context is indeterminate. Return authorized only when required event / gate / venue / schedule / route / resource rules pass. Return denied for a definitive policy mismatch and indeterminate when application state cannot be established.

## Clock and offline operation

The service uses ClockProvider by default. Clock-skew tolerance defaults to zero and cannot exceed five minutes. Verification time always comes from the injected ClockProvider (or the default system clock); do not let request / client payloads choose the verifier's trusted time.

For offline operation, all resolvers must use locally provisioned data. The core service does not fetch or synchronize status, manifests, or event context. Freshness can only be as strong as the last authenticated data provisioned to the device. Protect local trust / status storage from rollback, and surface the age / revision of provisioned evidence in application telemetry.

## Result handling

- valid: cryptographic proof and current required eligibility gates passed; not a redemption result.
- invalid: malformed / inconsistent cryptographic proof, invalid authority context, or forked context.
- ineligible: holder or caller context does not satisfy policy.
- not-yet-valid / expired: signed time window is not currently satisfied.
- revoked: authenticated current status says revoked.
- untrusted: authority or signer is not trusted.
- policy-incomplete: required proof roles / signer policy are not met.
- indeterminate: required trust, status, holder, authority context, or caller eligibility cannot be established from available data.

Never coerce indeterminate into valid. Pass only a valid result for the exact same document into the separate redeemer. Durable atomicity, replay protection, and multi-scanner coordination remain the responsibility of the redemption-store implementation and deployment.

## Security review checklist for a host integration

- [ ] Root trust is provisioned out of band and protected against rollback.
- [ ] Authority roster signatures and key-transition chains are verified before returning authenticated.
- [ ] Signer public-key descriptors are bound to the authenticated roster version.
- [ ] Status / revocation data is authenticated, versioned, expiry-bounded, and refreshed according to deployment risk.
- [ ] Holder authentication is bound to the supplied public-key fingerprint.
- [ ] Authority-context revisions are checked for signature validity, predecessor continuity, monotonic revision, and forks.
- [ ] Caller / profile evaluator uses authoritative local state rather than ticket-supplied assertions alone.
- [ ] Local clock and trust / status cache rollback are mitigated.
- [ ] indeterminate blocks admission and is not treated as successful verification.
- [ ] Redemption is performed separately using the intended durable coordination scope.