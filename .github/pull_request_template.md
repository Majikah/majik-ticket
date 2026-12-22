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

- [ ] The mandatory generic ticket-authority signature remains required; EventTicket maps the event-owner key to this role.
- [ ] The issuer signature remains separate from the authority signature, and staff signer roles cannot substitute for either mandatory role.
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

- [ ] Ticket-authority trust is established independently of an untrusted ticket; EventTicket authority is rooted in the trusted event-owner key.
- [ ] Issuer and staff authorization is checked against an authority-authenticated roster or trust configuration.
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