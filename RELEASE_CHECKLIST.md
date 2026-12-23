# First Public Release Checklist — MajikTicket 1.0.0

This checklist is for publishing the first major version of `@majikah/majik-ticket` after the release-readiness PR has been reviewed and merged. It does not publish the package or change repository visibility.

## Before merge

- [ ] Review the complete PR diff, especially protocol/specification changes, package exports, and the documentation-branch merge parent.
- [ ] CI is green on Node.js 22.12.0 and 24.x, including typecheck, unit tests, live HTTPS integration tests, build, package import checks, `npm pack --dry-run`, and production dependency audit.
- [ ] The package-lock root name/version matches package.json (`@majikah/majik-ticket@1.0.0`).
- [ ] Verify README, API reference, installation guide, CLI guide, security policy, MJKTIX spec, changelog, and MajikEvent integration guide use the same package name and V1 behavior boundaries.
- [ ] Confirm no secrets, generated build output, local databases, pending issuance sessions, or private keys are included.
- [ ] Verify the repository's security reporting settings and review outstanding security advisories/issues.

## Before npm publish

- [ ] Confirm the npm account is authenticated with permission to publish under the `@majikah` scope.
- [ ] Check whether `@majikah/majik-ticket` already exists; if it does, verify its owner, current version, and publication history before proceeding.
- [ ] Run `npm ci`, `npm run prepublishOnly`, and `npm pack --dry-run` from a clean checkout.
- [ ] Inspect generated package contents and verify README, CHANGELOG, API reference, installation guide, CLI guide, security policy, MJKTIX spec, contribution guide, and MajikEvent guide are included.
- [ ] Publish the exact reviewed commit as version `1.0.0` using the public scope access configured in package.json.
- [ ] Verify `npm view @majikah/majik-ticket version`, package metadata, README rendering, and all declared subpath imports after publication.

## After npm publish

- [ ] Create and push the `v1.0.0` tag from the reviewed release commit.
- [ ] Create the GitHub release with the `CHANGELOG.md` 1.0.0 notes.
- [ ] Confirm npm download/install in a clean Node.js 22.12.0 and 24.x project, including `/node` and `/cli` subpaths.
- [ ] Confirm package provenance / publication source where configured by the npm publishing environment.
- [ ] Only then make the GitHub repository public and verify public README, issue reporting, release, and package links.

## Release scope

Do not claim third-party cross-language interoperability certification, a hosted trust service, global redemption consensus, or per-date/per-session/per-inclusion use counters. Those are not V1 guarantees.