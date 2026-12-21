# Contributing to MajikTicket

MajikTicket is developed through phase-gated design and implementation. The initial phase establishes the product and protocol baseline; typed API contracts, deterministic-CBOR behavior, cryptographic operations, offline redemption, and CLI command execution are implemented in later phases.

## Before making a change

1. Read the [README](README.md), [Master Plan](MASTERPLAN.md), [Phase 0 decisions](docs/PHASE_0_DECISIONS.md), and [MJKTIX specification](MJKTIX_SPEC.md).
2. Read the relevant [architecture](docs/ARCHITECTURE.md), [ticket lifecycle](docs/TICKET_LIFECYCLE.md), [threat model](docs/THREAT_MODEL.md), [API surface](docs/API_SURFACE.md), and [CLI guide](docs/CLI.md).
3. Identify the roadmap phase the change belongs to. Keep each pull request focused on one coherent deliverable.
4. Check the open-decision register. Resolve a decision only when the current phase has enough implementation or interoperability evidence; otherwise record it and keep implementation from assuming an answer.
5. For cryptographic changes, verify the exact Majik Signature and Majik Key contracts and versions being targeted. Prefer narrow adapters over duplicated primitives.

## Branches and pull requests

- Create a focused branch from main. Suggested prefixes are docs/, feat/, fix/, test/, and security/.
- Use a conventional, descriptive title, such as "docs: establish Phase 0 ticket protocol baseline".
- Explain the motivation, design decisions, affected documents / modules, security implications, and intentionally deferred work.
- Update the PR template and development checklist as applicable.
- Do not merge a pull request merely because it is mergeable; review the protocol and validation record first.

## Documentation and protocol changes

- Update MJKTIX_SPEC.md when wire format, canonicalization, proof semantics, algorithm policy, or versioning changes.
- Update ARCHITECTURE.md when module boundaries, provider ports, or public API responsibilities change.
- Update TICKET_LIFECYCLE.md when issuance, co-signing, holder acceptance, finalization, verification, redemption, cancellation, or expiry behavior changes.
- Update THREAT_MODEL.md when trust assumptions, attack surfaces, or mitigations change.
- Update ROADMAP.md and CHECKLIST.md to reflect actual status. Do not mark planned work complete without evidence.
- Keep protocol version, payload schema, container, ticket profile, and Majik Signature envelope versions distinct.
- Do not silently change the meaning of an existing version. Security-semantic changes require an explicit compatibility decision.

## Security and privacy

- Never commit private keys, raw key bytes, seeds, mnemonics, recovery phrases, passphrases, unlocked key exports, access tokens, production credentials, or real user secrets.
- A ticket file may contain public keys and public verification evidence only. Embedded keys are not trusted solely because they are present in the file.
- Preserve the mandatory event-owner signature and the separate issuer signature.
- Do not weaken signer allowlists, exact algorithm requirements, expiry checks, envelope sealing, or finalization attestation for convenience.
- Do not claim that a signature prevents copying or that independent offline scanners can enforce a global redemption count.
- Do not describe a local clock as a trusted time source.
- Treat every parsed ticket, trust bundle, event manifest, and redemption receipt as untrusted until its relevant verification completes.
- Report suspected vulnerabilities through a private security-reporting path rather than publishing exploit details in an ordinary issue.

## Validation expectations

Every pull request must state the validation actually performed. Do not claim that a test, build, signature verification, or manual review was performed unless it was actually run.

Vitest is the required unit-test framework. Package scripts and test suites will be introduced with the Phase 1 scaffold. For documentation-only changes, review consistency across the README, Master Plan, specification, architecture, lifecycle, threat model, roadmap, and checklist. For source changes, review exported declarations, error behavior, serialization compatibility, runtime behavior, and relevant positive, negative, and adversarial tests.

## CI policy

Phase 0 intentionally does not introduce GitHub Actions or another CI workflow. The supported runtime matrix, required jobs, permissions, dependency checks, and security automation will be designed and reviewed in a later implementation phase before workflows are added.
