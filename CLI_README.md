# MajikTicket CLI

The MajikTicket command-line interface is a Node.js tool for validating draft files, issuing tickets through an installed host integration, inspecting tickets, verifying them, redeeming them, and managing local redemption evidence.

The scoped package is **@majikah/majik-ticket**. The installed executable names remain **mjktix** and **majik-ticket**. The CLI does not generate cryptographic keys and does not invent authority trust. It calls the same MajikTicket services used by TypeScript applications.

For a complete organizer and scanner setup, see [INSTALLATION_GUIDE.md](INSTALLATION_GUIDE.md). For security requirements, see [SECURITY.md](SECURITY.md).

## Requirements and installation

- Node.js 22.12.0 or newer.
- The MajikTicket package.
- An operator-owned local ESM provider module for signing, verification, and other deployment-specific services.

Once MajikTicket has been published to the npm registry, install it globally:

~~~sh
npm install --global @majikah/majik-ticket
mjktix --help
~~~

To generate an organizer key, use the companion Majik Key CLI. It is a separate package and command:

~~~sh
npx @majikah/majik-key generate
~~~

The key-generation command creates the encrypted Majik Key account and guides the operator through recovery-phrase handling. Store recovery phrases offline and never copy them into command-line arguments, scripts, or logs. Check the companion package release notes and actual registry version before using a specific CLI version.

## Configure the host provider

Issuing and verifying tickets require deployment-owned services. Set the environment variable **MAJIK_TICKET_CLI_PROVIDER** to a local JavaScript or ESM module path.

Bash:

~~~sh
export MAJIK_TICKET_CLI_PROVIDER="$PWD/ticket-cli-provider.mjs"
~~~

PowerShell:

~~~powershell
$env:MAJIK_TICKET_CLI_PROVIDER = (Resolve-Path .\ticket-cli-provider.mjs).Path
~~~

The module must export an asynchronous or synchronous function named **createMajikTicketCliHost**. It returns an object with:

| Member | Required | Responsibility |
| --- | ---: | --- |
| createSdk(keyReferences) | Yes | Build a configured MajikTicket instance using the supplied opaque key references. |
| resolveVerificationContext(ticket) | Yes | Load authenticated scanner/event/holder context for this exact ticket. |
| verifierId | No for verify; required for redeem | Stable identity of this scanner installation. |

The host module is trusted executable code. It must resolve keys through a secure local key provider or operating-system vault, configure independent authority trust and signer-roster data, configure a durable redemption store where required, and obtain verification context from authenticated application state.

Example provider contract:

~~~js
// ticket-cli-provider.mjs
// Implement these imports using your own secure vault, trust store, and
// authenticated scanner configuration. Never read secrets from CLI arguments.
import { loadTicketRuntime } from "./private-ticket-runtime.mjs";

export async function createMajikTicketCliHost() {
  const runtime = await loadTicketRuntime();

  return {
    createSdk(keyReferences) {
      return runtime.createSdk(keyReferences);
    },
    resolveVerificationContext(ticket) {
      return runtime.resolveVerificationContext(ticket);
    },
    verifierId: runtime.verifierId,
  };
}
~~~

The imported runtime is application-owned code, not a built-in MajikTicket helper. The host is responsible for loading current trust and key references securely.

## Commands

### Draft commands

| Command | Effect |
| --- | --- |
| mjktix draft validate <input.json> | Validate a complete draft JSON object through MajikTicket.createDraft. |
| mjktix draft inspect <input.json> | Validate and display the unsigned draft shape without issuing it. |

A CLI draft must contain the full profile descriptor and profile data. For event-entry it must include attendanceMode in profileData; the TypeScript convenience methods supply that value for callers.

### Issue a ticket

~~~sh
mjktix issue ./event-ticket-draft.json --authority-key-ref keychain:authority-ticket-key --issuer-key-ref keychain:organizer-issuer-key --pending-file ./private-pending-session.json --output ./tickets/admission-001.mjktix
~~~

Use a local path and opaque provider references. The CLI rejects raw key bytes and secrets. The output file is never overwritten.

If all required signatures are already available, the CLI finalizes the ticket and writes the output. If staff or holder signatures are still outstanding, it writes a public-evidence session to the pending file and reports the missing signers. A pending file must be kept in one authoritative location; do not copy it to multiple workers or devices.

### Collect a staff or holder signature

~~~sh
mjktix cosign ./private-pending-session.json --signer-id gate-staff-01 --signer-key-ref keychain:gate-staff-01
~~~

Each co-sign command restores the session, revalidates its trust and proofs, collects one authorized signer proof, and atomically replaces the session file. Repeat for every outstanding signer required by the ticket's signing policy.

### Finalize the ticket

~~~sh
mjktix finalize ./private-pending-session.json --authority-key-ref keychain:authority-ticket-key --issuer-key-ref keychain:organizer-issuer-key --output ./tickets/admission-001.mjktix
~~~

Finalization restores the session, rechecks every proof against current signer authorization, seals the signature envelope, obtains the authority finalization attestation, and writes a new finalized ticket file. The pending session and output paths must be different.

### Inspect a ticket

~~~sh
mjktix inspect ./tickets/admission-001.mjktix
~~~

Inspection parses and displays ticket information. The result is explicitly **unverified**. It is not an admission decision.

JSON input files with a .json extension are parsed as strict JSON text. Other ticket inputs are treated as binary ticket bytes.

### Verify a ticket

~~~sh
mjktix verify ./tickets/admission-001.mjktix
~~~

Verification requires the configured host provider. It must resolve the authority root, authenticated signer roster, ticket status, optional authority context, holder identity, and application-specific event/gate context from trusted local sources.

A result other than **valid** is not an admission pass. Missing or stale data produces an indeterminate/rejected result rather than a successful verification.

### Verify and redeem a ticket

~~~sh
mjktix redeem ./tickets/admission-001.mjktix --attempt-file ./redemption-attempts/admission-001.json --receipt-key-ref keychain:scanner-receipt-key
~~~

This command first verifies the ticket. Only a valid result is passed to the configured redeemer. The exact redemption attempt is stored so an uncertain operation can be retried with the same ID and timestamp.

Do not delete an attempt file until the result has been resolved. Do not create a different attempt just because the scanner did not receive a response from the store.

### Inspect and export a local ledger

~~~sh
mjktix ledger inspect ./data/redemption-ledger.json
mjktix ledger export ./data/redemption-ledger.json -o ./backups/redemption-ledger-backup.json
~~~

Ledger inspection checks the local hash chain and summarizes the stored receipts. Export writes a canonical snapshot to a new output file. Keep an independently retained checkpoint outside the snapshot; restoring an older valid hash-chain snapshot cannot be detected by that snapshot alone.

A file ledger is a same-host coordination mechanism. It is not a shared global ledger for disconnected scanners.

### Inspect authority trust

~~~sh
mjktix authority trust inspect ./trust/authority-bundle.json
~~~

This operation checks the bundle's structure and displays its authority and revision information. It deliberately reports **trustState: unverified**. Structural inspection is not authentication.

### Import authority trust

~~~sh
mjktix authority trust import ./trust/authority-bundle.json
~~~

Trust import is delegated to an optional host-specific handler. The core CLI does not provide a general root-provisioning workflow. The deployment must validate the bundle against an out-of-band root and enforce a monotonic checkpoint.

## Key references and safe inputs

CLI options ending in key reference accept opaque local provider references such as:

- keychain:authority-ticket-key
- vault:events/issuer-primary
- osstore:scanner/receipt-key

These are examples of provider-specific names, not built-in stores. The host module decides what reference formats it recognizes. Raw private-key bytes, seeds, mnemonic phrases, recovery phrases, passphrases, and passwords are not accepted as key references.

## Output contract and exit codes

Commands emit one JSON result envelope using schema **MJKTIX-CLI-RESULT**, version **1**. The envelope includes status, operation, and either data or an error object.

| Exit code | Name | Meaning |
| ---: | --- | --- |
| 0 | SUCCESS | Operation completed successfully. |
| 1 | FAILED | Operation failed or verification/redemption was rejected. |
| 2 | USAGE | Invalid command or command-line usage. |
| 3 | NOT_IMPLEMENTED | Required host provider, handler, or configured service is unavailable. |

A JSON response with status rejected or unavailable is not a successful ticket operation.

## Operational notes

- Output files are created exclusively and existing files are not overwritten.
- Sensitive files created by the CLI use owner-only permissions where supported.
- Resumable session updates use an exclusive lock and atomic replacement.
- A host provider must be a local .js or .mjs module path. Remote URLs and package specifiers are intentionally rejected.
- The CLI does not upload tickets, send invitations, process payments, provision scanner devices, generate keys, or sync a hosted event database.
- authority trust inspect does not authenticate trust; authority trust import requires a host-specific handler.
- The CLI's command surface is an interface to the SDK. The host provider remains part of the trusted deployment.
