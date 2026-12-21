## Summary

<!-- What does this PR change, and why? -->

## Scope

- [ ] Documentation / specification only
- [ ] API or type contracts
- [ ] Implementation
- [ ] Tests
- [ ] Security hardening
- [ ] Packaging / release

## Design impact

- [ ] The mandatory event-owner signature remains required.
- [ ] Issuer and staff signer roles are explicit and cannot silently substitute for the event-owner proof.
- [ ] Usage limits, ticket validity, and signature expiration are treated as distinct concepts.
- [ ] Offline verification and redemption-state limitations are documented.
- [ ] Public API and protocol-versioning impact is documented.
- [ ] Backward-compatibility and migration impact is documented.
- [ ] Unresolved decisions are recorded rather than silently assumed.

## Validation and tests

- [ ] Vitest unit tests added or updated.
- [ ] Positive and negative cases are covered.
- [ ] JSON / deterministic-CBOR round-trip or conformance tests are covered, where applicable.
- [ ] Multi-signer and algorithm-policy cases are covered, where applicable.
- [ ] Replay, expiry, redemption-limit, and offline-state cases are covered, where applicable.
- [ ] Typecheck, build, and test results are recorded.
- [ ] Not applicable (explain why):

## Security review

- [ ] Event-owner trust is established independently of an untrusted ticket.
- [ ] Issuer and staff authorization is checked against an event-authenticated roster or trust configuration.
- [ ] No private keys, seeds, recovery phrases, passphrases, or reusable secrets are serialized.
- [ ] Exact algorithm requirements are enforced without downgrade or partial-hybrid acceptance.
- [ ] Ticket expiry is enforced independently of signature validity.
- [ ] Redemption limits are enforced through an appropriate durable state mechanism.
- [ ] Offline replay and revocation freshness limitations are considered.
- [ ] Input bounds, parser behavior, and unknown critical fields are considered.
- [ ] Error and logging behavior does not expose sensitive information.
- [ ] Threat-model or residual-risk documentation is updated when needed.

## Operational impact

- [ ] No network dependency is introduced into the offline core.
- [ ] No CI / workflow change.
- [ ] CI / workflow change is separately justified and reviewed.
- [ ] Dependency changes are justified and reviewed.
- [ ] Documentation and examples are updated.

## Checklist

- [ ] Changes follow the DRY, protocol-versioned architecture.
- [ ] Public APIs have typed, predictable error behavior.
- [ ] Parsing and verification are separate operations.
- [ ] No unrelated changes are included.
- [ ] Relevant items in CHECKLIST.md are updated.

## Notes for reviewers

<!-- Risks, trade-offs, open questions, or specific review requests. -->