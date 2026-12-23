# MajikTicket CLI

**Registered executable:** `mjktix`  
**Registered alias:** `majik-ticket`  
**Status:** The package registers both executable names and implements the Commander routing shell with injectable handlers. Production command handlers, safe local key-handle selection, ledger/trust import/export workflows, and complete machine-readable output/exit-code behavior remain Phase 7 work. The examples below describe the intended command surface; they are not a claim that each command is operational today.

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
mjktix issue ./ticket-draft.json --authority-key <authority-key-ref> --issuer-key <issuer-key-ref> --output ./ticket.mjktix
mjktix cosign ./ticket-pending.mjktix --key <staff-key-ref> --output ./ticket-updated.mjktix
mjktix finalize ./ticket-pending.mjktix --authority-key <authority-key-ref> --output ./ticket-final.mjktix
~~~

The authority key and issuer key are separate required roles. Additional staff signers follow the signed policy. A ticket requiring holder acceptance remains pending until that proof is collected. Finalization revalidates every required proof before sealing and creating the authority attestation.

### Inspection and verification

~~~sh
mjktix inspect ./ticket.mjktix
mjktix inspect ./ticket.mjktix --json
mjktix verify ./ticket.mjktix --trust-store ./authority-trust.json
~~~

Inspection parses and displays untrusted claims. Verification requires independently provisioned authority trust and applicable local policy / status inputs. Inspection must never be presented as successful verification.

### Redemption and ledger

~~~sh
mjktix redeem ./ticket.mjktix --trust-store ./authority-trust.json --ledger ./authority-ledger.db --scanner-id north-gate
mjktix ledger inspect ./authority-ledger.db --ticket-id <ticket-id>
mjktix ledger export ./authority-ledger.db --output ./redemptions.json
~~~

Redemption is stateful and must use an atomic local store. It is not equivalent to verify. The command must report the ledger's coordination scope and must not claim global single-use enforcement across disconnected scanners.

### Ticket-authority trust material

~~~sh
mjktix authority trust inspect ./authority-trust.json
mjktix authority trust import ./authority-trust.json
~~~

These command names are provisional and depend on the generic authority-manifest / trust-bundle design. Event schedule amendment creation and publication belong to the MajikEvent SDK, not the generic MajikTicket CLI. Importing a bundle does not make it trusted automatically; the provenance / trust-on-first-use workflow must be explicit.

### Authority-context update inspection

The generic CLI may verify or inspect authority-context update bundles supplied by an authority resolver. It does not own event scheduling commands. An organizer's `reschedule` operation is a MajikEvent operation that creates and signs an event schedule amendment for the existing `eventId`. It must not rewrite or re-sign issued ticket files.

A future ticket-amendment command may inspect or verify separate ticket amendment documents after that protocol is specified. No CLI command may append signatures to an existing finalized .mjktix file or imply that an event schedule update changes the ticket's expiresAt.
## 2. Identifier presentation

The CLI displays `EventId` and `TicketId` as canonical lowercase UUIDv4 strings. Commands that look up tickets or event context reject malformed UUIDs and UUIDs with unsupported version / variant bits. The CLI does not generate a new ID when inspecting or parsing an existing ticket, and it does not allow a finalized ticket's ID to be edited.

Event IDs are displayed as UUIDv4 strings. Digest-valued fields are displayed using the `MajikHash` JSON representation, including the `alg` field. A bare hexadecimal digest without its algorithm identifier is not a complete digest representation. The CLI must not present the current `MajikKey.fingerprint` as though it were an MJKTIX `MajikHash` value.

See [Identity, identifiers, and crypto-agile hashing](IDENTITY_AND_HASHING.md).

## 3. Output and exit behavior

The final CLI should support machine-readable JSON output where appropriate. Proposed exit behavior:

- 0: operation completed successfully.
- 1: operation rejected or failed (invalid ticket, invalid signature, expired, policy failure, redemption exhausted, storage failure).
- 2: command usage / argument error.
- 3: operation unavailable because a required phase or provider is not implemented.
- Additional stable codes may be introduced during Phase 1, but must be documented.

A command must not print success, report a ticket as finalized, or create a final output file unless the underlying operation completed and the output passed the required validation.

## 4. Key and secret handling

- --authority-key, --issuer-key, and --key identify local Majik Key handles or provider references.
- They are not passphrases or private-key-byte arguments.
- Never put private keys, raw key bytes, seeds, mnemonics, recovery phrases, or passphrases in shell history or process arguments.
- If a provider needs interactive unlock, use its supported secure prompt / UI flow rather than a command-line secret argument.
- Verification requires public trust material, not private keys.
- Ticket and ledger outputs may contain sensitive operational data; file permissions and output destinations must be considered.

## 5. Architecture and testing

The Commander layer is a presentation adapter. It must call the same library operations as TypeScript applications and must not implement a second signing, verification, or redemption stack.

Command registration should be testable with injected operation handlers and I/O adapters. Tests must cover required options, command routing, JSON output, exit codes, failure behavior, and the rule that an unimplemented operation never reports success.

No CLI command should require a cloud connection for local parsing, verification, or redemption.
