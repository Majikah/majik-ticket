# Contributing

Thank you for helping improve MajikTicket.

## Before submitting a change

- Read [MJKTIX_SPEC.md](MJKTIX_SPEC.md) before changing the wire format, canonical encoding, digest scope, proof model, or protocol behavior.
- Read [SECURITY.md](SECURITY.md) before changing trust resolution, verification, key handling, redemption, or metadata refresh.
- Keep the portable core independent of Node-only APIs and application-specific ticketing systems.
- Preserve fail-closed behavior. Missing or stale trust and context must not become a successful verification result.
- Add or update tests for behavior changes and keep public API documentation accurate.

## Local development

Use Node.js 22.12.0 or newer. The published package is `@majikah/majik-ticket`; preserve the scoped import paths and the unscoped CLI command names.

~~~sh
npm ci
npm run typecheck
npm test
npm run test:integration
npm run test:package
~~~

Run the integration suite when the change affects a provider or network boundary:

~~~sh
npm run test:integration
~~~

## Pull requests

Describe the user-visible behavior, affected APIs or protocol rules, security implications, tests run, and any migration considerations. Include examples for public API changes and update the relevant root documentation.

Do not include real keys, recovery phrases, personal attendee data, production ticket contents, or secrets in commits, test fixtures, issue reports, or logs.

## License

By contributing, you agree that your contributions are provided under the repository's Apache-2.0 license.
