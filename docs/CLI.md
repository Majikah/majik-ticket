# MajikTicket CLI

**Proposed executable:** mjktix  
**Secondary alias:** majik-ticket  
**Status:** Phase 0 command design. No ticket operations are implemented yet.

The Commander-based CLI will use argument parsing and command composition only. All ticket operations must delegate to the same factory, issuer, verifier, policy evaluator, and redeemer as the TypeScript API.

## 1. Command groups

### Draft and validation

~~~sh
mjktix draft validate ./ticket-draft.json
mjktix draft inspect ./ticket-draft.json --json
~~~

Draft validation checks local input structure and policy completeness. It does not issue a ticket or prove that an event / issuer is trusted.

### Issuance and co-signing

~~~sh
mjktix issue ./ticket-draft.json --event-key <event-key-ref> --issuer-key <issuer-key-ref> --output ./ticket.mjktix
mjktix cosign ./ticket-pending.mjktix --key <staff-key-ref> --output ./ticket-updated.mjktix
mjktix finalize ./ticket-pending.mjktix --event-key <event-key-ref> --output ./ticket-final.mjktix
~~~

The event-owner key and issuer key are separate required roles. Additional staff signers follow the signed policy. A ticket requiring holder acceptance remains pending until that proof is collected. Finalization revalidates every required proof before sealing and creating the event-owner attestation.

### Inspection and verification

~~~sh
mjktix inspect ./ticket.mjktix
mjktix inspect ./ticket.mjktix --json
mjktix verify ./ticket.mjktix --trust-store ./event-trust.json
~~~

Inspection parses and displays untrusted claims. Verification requires independently provisioned event trust and applicable local policy / status inputs. Inspection must never be presented as successful verification.

### Redemption and ledger

~~~sh
mjktix redeem ./ticket.mjktix --trust-store ./event-trust.json --ledger ./event-ledger.db --scanner-id north-gate
mjktix ledger inspect ./event-ledger.db --ticket-id <ticket-id>
mjktix ledger export ./event-ledger.db --output ./redemptions.json
~~~

Redemption is stateful and must use an atomic local store. It is not equivalent to verify. The command must report the ledger's coordination scope and must not claim global single-use enforcement across disconnected scanners.

### Event trust material

~~~sh
mjktix event trust inspect ./event-trust.json
mjktix event trust import ./event-trust.json
~~~

These command names are provisional and depend on the event-manifest / trust-bundle design. Importing a bundle does not make it trusted automatically; the provenance / trust-on-first-use workflow must be explicit.

## 2. Output and exit behavior

The final CLI should support machine-readable JSON output where appropriate. Proposed exit behavior:

- 0: operation completed successfully.
- 1: operation rejected or failed (invalid ticket, invalid signature, expired, policy failure, redemption exhausted, storage failure).
- 2: command usage / argument error.
- 3: operation unavailable because a required phase or provider is not implemented.
- Additional stable codes may be introduced during Phase 1, but must be documented.

A command must not print success, report a ticket as finalized, or create a final output file unless the underlying operation completed and the output passed the required validation.

## 3. Key and secret handling

- --event-key, --issuer-key, and --key identify local Majik Key handles or provider references.
- They are not passphrases or private-key-byte arguments.
- Never put private keys, raw key bytes, seeds, mnemonics, recovery phrases, or passphrases in shell history or process arguments.
- If a provider needs interactive unlock, use its supported secure prompt / UI flow rather than a command-line secret argument.
- Verification requires public trust material, not private keys.
- Ticket and ledger outputs may contain sensitive operational data; file permissions and output destinations must be considered.

## 4. Architecture and testing

The Commander layer is a presentation adapter. It must call the same library operations as TypeScript applications and must not implement a second signing, verification, or redemption stack.

Command registration should be testable with injected operation handlers and I/O adapters. Tests must cover required options, command routing, JSON output, exit codes, failure behavior, and the rule that an unimplemented operation never reports success.

No CLI command should require a cloud connection for local parsing, verification, or redemption.
