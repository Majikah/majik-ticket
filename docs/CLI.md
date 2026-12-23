# MajikTicket CLI

**Primary executable:** `mjktix`  
**Compatibility alias:** `majik-ticket`  
**Package:** `majik-ticket`  
**Runtime:** Node.js `>=22.12.0`

The CLI is a Node.js presentation adapter over the public MajikTicket SDK. Parsing, draft validation, issuance, verification, and redemption delegate to the same facade/services used by TypeScript applications. The CLI does not implement separate cryptographic, trust, or redemption logic.

## Host provider

Verification and signing need deployment-owned dependencies. Configure a local ESM provider module with:

```powershell
$env:MAJIK_TICKET_CLI_PROVIDER = ".\\majik-ticket-cli-provider.mjs"
```

The module must export `createMajikTicketCliHost()`. It returns a host implementing:

- `createSdk(keyReferences)`: compose and return a configured `MajikTicket` facade, resolving any supplied opaque key references through the deployment's local Majik Key/keychain provider. Configure the issuer, verifier, and optional redeemer here.
- `resolveVerificationContext(ticket)`: return scanner, event, holder, and caller context from independently authenticated local state. Never derive the currently served event or presenter identity from the ticket being scanned.
- `verifierId`: the stable, provisioned identity of this scanner/verifier installation.

The provider is local executable code and is part of the trusted computing base. Protect its file and the key-provider configuration. The loader accepts a local `.mjs` or `.js` path; it does not download remote provider modules.

## Commands

### Draft validation and inspection

```sh
mjktix draft validate ./ticket-draft.json
mjktix draft inspect ./ticket-draft.json
```

Validation calls `MajikTicket.createDraft()` and validates the common draft/profile contract. Draft inspection validates and displays the normalized unsigned draft; it does not issue a ticket or establish authority trust.

### Issue

```sh
mjktix issue ./ticket-draft.json \
  --authority-key-ref keychain:organizer-authority \
  --issuer-key-ref keychain:box-office-issuer \
  --output ./ticket.mjktix
```

The command calls the configured SDK's `createDraft()`, `issuer.issue()`, `issuer.finalize()`, and `serialize()` services. It writes the finalized ticket with exclusive-create semantics; an existing output path is not overwritten.

The current command completes issuance in one invocation. It succeeds only when the configured provider can satisfy all mandatory proof requirements for that invocation. A ticket requiring additional staff/holder signatures remains pending after the initial issue operation; the current command does not collect those extra proofs and finalization fails without them.

### Inspect

```sh
mjktix inspect ./ticket.mjktix
```

Inspect parses CBOR `.mjktix` files or strict JSON `.json` representations and displays the parsed document. Output always includes:

- `trustState: "unverified"`
- `verificationStatus: "not_performed"`
- A warning that claims and embedded signer/key information are untrusted.

Inspect never invokes the verifier and must not be described as a successful authentication check.

### Verify

```sh
mjktix verify ./ticket.mjktix
```

Verify calls `MajikTicket.verifier.verify()` using the SDK instance supplied by the host and context returned by `resolveVerificationContext()`. The host must independently provision authority trust, status, roster, current event context, presenter identity, and any required application context. Missing or stale required evidence must fail closed through the SDK's typed verification outcome.

A `valid` result is authenticity and eligibility at the verification instant; it does not consume a ticket use.

### Redeem

```sh
mjktix redeem ./ticket.mjktix \
  --attempt-file ./redemption-attempts/event-a-ticket-123.json \
  --receipt-key-ref keychain:north-gate-receipt-key
```

Redeem first invokes the same verification flow as `verify`. It calls `MajikTicket.redeemer.redeem()` only when the result is `valid`, a durable redeemer is configured, and the host provides the scanner's authenticated `verifierId`.

The required `--attempt-file` stores the stable `redemptionId` and `redeemedAt` for one logical attempt. The CLI creates it exclusively with owner-only permissions where supported, syncs it before calling the redemption store, and reuses it on later invocations. Keep it for exact retries. Use a new attempt file only for a genuinely new presentation attempt. Do not delete an attempt file while the result of the corresponding redemption is uncertain.

The CLI re-verifies the ticket on each invocation. A persisted attempt preserves store idempotency; it does not bypass current verification requirements. Redemption guarantees remain bounded by the configured store's coordination scope. Disconnected scanners with separate ledgers cannot enforce global single-use.

## Commands with outstanding lifecycle support

The following commands are registered but are not operational in the core CLI yet:

- `cosign` and `finalize`: issuance returns opaque, process-local, one-use `PendingTicket` handles. They cannot safely be reconstructed from a path in another process. These commands return `unavailable` until a secure persistent pending-issuance workflow is designed and implemented. A programmatic extension handler may be provided, but it must preserve the SDK's one-use handle and authorization checks.
- `ledger inspect/export` and `authority trust inspect/import`: deployment-specific file formats, authenticated import provenance, and operator workflows still need implementations. Optional programmatic extension handlers are supported.

Command registration is not proof that these outstanding operations are implemented.

## Key references and secret handling

Key options use opaque provider references in the form `provider:handle`, for example `keychain:organizer-authority`. The CLI rejects raw key material and values that do not match the reference syntax.

Never pass any of the following as command arguments or environment values:

- Private-key bytes or serialized private keys.
- Mnemonics, seeds, recovery phrases, or passphrases.
- Any secret intended to unlock a Majik Key.

The host provider resolves an opaque reference into a local protected key handle. Interactive unlock must use the provider's secure prompt/UI. Verification should use public trust material and must not ask for authority private keys.

## Machine-readable output

Every command result emits one JSON envelope. Explicit `--help` requests display Commander help text instead:

```json
{
  "schema": "MJKTIX-CLI-RESULT",
  "version": 1,
  "status": "success",
  "operation": "verify",
  "data": {
    "verification": {
      "status": "valid",
      "eligible": true
    }
  }
}
```

The top-level `status` is one of:

- `success`: the requested operation completed. For verify/redeem, the typed outcome is included in `data`.
- `rejected`: verification or redemption returned a non-success domain outcome; no redemption is claimed.
- `unavailable`: the operation or required host provider is not implemented/configured.
- `error`: an operational or validation exception occurred.

The domain-level status and stable MajikTicket error code remain in the result/error payload. Consumers should inspect both the envelope and operation-specific outcome instead of treating every JSON response as a successful ticket action.

## Exit codes

| Code | Meaning |
| --- | --- |
| `0` | Operation completed successfully. |
| `1` | Ticket rejected or operation failed (invalid, expired, ineligible, untrusted, exhausted, storage/provider failure). |
| `2` | Command usage or argument error. |
| `3` | Command or required provider is unavailable/not implemented. |

No command may print a success result, report a ticket finalized, or create a finalized output file until the underlying SDK operation completed successfully and output serialization completed.

## Package exports and runtime checks

The package exposes:

- `majik-ticket`: browser-safe public SDK entry point.
- `majik-ticket/cli`: CLI factory, host contract, and host-provider loader.
- `majik-ticket/cbor`: deterministic-CBOR utilities.
- `majik-ticket/node`: Node.js-specific `FileRedemptionStore` and `NodeMetadataRefreshProvider`.

Both `mjktix` and `majik-ticket` point to the same `dist/cli/bin.js` entry point. The package declares Node.js `>=22.12.0`; additional runtimes are not claimed.

Run the package export/runtime smoke check with:

```sh
npm run test:package
```

This builds the package, checks the declared Node engine floor against the executing runtime, verifies that all declared export targets exist under `dist/`, imports the executable module entry points, and checks the binary names/shebang. `prepublishOnly` runs typecheck, the complete Vitest suite, and this package check. Before a release, maintainers must also run the full validation matrix on the declared minimum Node.js version and any additional runtime version they intend to support.

## Architecture and testing

The Commander layer is a presentation adapter. Every implemented operation calls the same SDK facade/services as TypeScript applications. Host providers resolve protected local key handles and supply authenticated context; they must not introduce alternate signing, verification, or redemption logic.

The CLI has focused tests under `test/cli` for service delegation, unverified inspection, safe key references, redemption gating, output envelopes, and unavailable-operation behavior. It does not require a cloud service for local parsing, verification, or redemption.
