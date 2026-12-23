# Contributing to MajikTicket

MajikTicket is developed through phase-gated implementation. Changes must preserve the protocol's trust boundaries, canonical serialization rules, immutability, and explicit offline coordination limits.

## Before making a change

1. Read the [README](README.md), [MJKTIX specification](MJKTIX_SPEC.md), and [current roadmap](ROADMAP.md).
2. Consult the relevant technical references: [API reference](docs/API_REFERENCE.md), [architecture](docs/ARCHITECTURE.md), [ticket lifecycle](docs/TICKET_LIFECYCLE.md), [offline verification](docs/OFFLINE_VERIFICATION.md), [threat model](docs/THREAT_MODEL.md), and [CLI guide](docs/CLI.md).
3. Review [CHECKLIST.md](CHECKLIST.md) for existing requirements and open gates. Use [implementation history](docs/IMPLEMENTATION_HISTORY.md) for accepted decisions and phase context.
4. Keep each pull request focused on one coherent deliverable. Identify its phase and update the roadmap/checklist when the implementation state changes.
5. For cryptographic changes, verify the exact Majik Signature and Majik Key contracts and versions being targeted. Reuse their public APIs rather than duplicating primitives.

## Branches and pull requests

- Use a descriptive branch name such as `feat/holder-proof-policy`, `fix/cbor-parser-boundary`, or `docs/refresh-integration-guide`.
- Use a conventional, descriptive pull-request title.
- Explain the behavior change, protocol impact, trust assumptions, compatibility implications, and deployment responsibilities.
- Include positive, negative, and adversarial tests for security-sensitive behavior.
- Do not add GitHub Actions or other CI workflows as incidental changes. Workflow design and permissions require a separate, explicit review.

## Documentation and protocol changes

- Treat [MJKTIX_SPEC.md](MJKTIX_SPEC.md) as the normative protocol reference. Update it when a change affects the wire format, canonicalization, proof binding, or normative behavior.
- Update [API_REFERENCE.md](docs/API_REFERENCE.md) for public exports and service contracts.
- Update [ARCHITECTURE.md](docs/ARCHITECTURE.md), [TICKET_LIFECYCLE.md](docs/TICKET_LIFECYCLE.md), [OFFLINE_VERIFICATION.md](docs/OFFLINE_VERIFICATION.md), or [THREAT_MODEL.md](docs/THREAT_MODEL.md) when their respective boundaries change.
- Update [ROADMAP.md](ROADMAP.md) and [CHECKLIST.md](CHECKLIST.md) to reflect actual implementation evidence. Do not mark an item complete merely because it is described in a plan.
- Keep the README as an entry point; do not duplicate the full API or phase plans there.
- Preserve decision context in [IMPLEMENTATION_HISTORY.md](docs/IMPLEMENTATION_HISTORY.md) when a design decision is superseded or a milestone is completed.

## Security and privacy

- Treat parsed tickets, trust bundles, authority manifests, status/context records, and redemption receipts as untrusted until their relevant verification completes.
- Never serialize private keys, seeds, mnemonics, recovery phrases, or reusable secrets into tickets, logs, fixtures, or diagnostic output.
- Do not treat ticket-embedded public keys or unsigned metadata URLs as trust anchors.
- Do not weaken fail-closed handling for unknown versions, unsupported critical fields, incomplete signature sets, invalid trust, or indeterminate eligibility.
- Do not claim anti-copy protection for bearer tickets or global single-use enforcement across disconnected scanners.

## Validation expectations

The required unit-test framework is Vitest. Run the repository's supported checks before requesting review. The package smoke test builds and imports the declared entry points, checks the executable aliases, and verifies the running Node.js version against the package engine floor:

```sh
npm ci
npm run typecheck
npm test
npm run build
npm run test:package
```

For a focused change, also run the directly affected test file(s). For documentation-only changes, verify internal links, current status statements, package names, command examples, and consistency between the specification, API reference, threat model, roadmap, and checklist.

## Runtime and workflow policy

The package manifest currently declares Node.js `>=22.12.0`. Do not claim support for additional runtimes unless the package metadata and conformance/test matrix are updated and validated. The repository currently has no GitHub Actions workflow runs; do not describe CI as a passing validation source unless workflows are added and their results are actually available.
