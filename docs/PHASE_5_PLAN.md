# Phase 5 — Durable Offline Redemption

**Status:** Planning baseline. The existing `RedemptionStore` port and `MajikTicketRedeemer` façade provide the initial service boundary, but the repository does not yet include a concrete durable store, atomic quota enforcement, or signed redemption receipts.

## 1. Goal

Enforce a ticket's immutable usage allowance within an explicitly defined local coordination scope. Persist every accepted use outside the signed ticket, return auditable redemption evidence, and make retries, concurrency, recovery, and storage failures deterministic.

Phase 5 completes the local redemption boundary. It does not create global single-use guarantees across disconnected scanners and does not introduce a required cloud service.

## 2. Scope and invariants

### 2.1 Verification remains a prerequisite

- Redemption requires a `ValidTicketVerificationResult` whose `ticketId` matches the exact `FinalizedTicket`.
- The request carries both the persisted attempt timestamp and a fresh per-call `checkedAt`. The store must resolve an existing redemption ID first: an exact previously committed attempt returns its original result even after expiry. For a new ID, the store must enforce the signed window atomically using `checkedAt`; `notBefore` is inclusive and `expiresAt` is exclusive. A ticket that expires after verification but before a new atomic consume must not be redeemed.
- The verification result must not be future-dated. Applications should perform verification immediately before redemption so locally cached revocation, trust, holder, and authority-context data are as current as their offline deployment permits.
- A redemption store is not a verifier. It must not trust ticket-provided keys or attempt to repeat the signature-verification pipeline.
- A failed, ineligible, expired, revoked, untrusted, or indeterminate verification result must never reach the store.

### 2.2 Usage accounting

The signed `TicketUsagePolicy` is immutable; mutable counts belong only in the redemption ledger.

| Policy | Allowed committed uses | Remaining uses |
| --- | --- | --- |
| `single` | Exactly one | `0` after the first commit |
| `limited` | At most `maxRedemptions` | Maximum minus committed uses |
| `unlimited` | No count ceiling before ticket expiry | `null` |

- The store allocates a one-based ordinal for each committed use. Callers must not choose or predict the next ordinal.
- Each committed use records the authority ID, ticket ID, canonical ticket digest, redemption ID, verifier/scanner ID, ordinal, and canonical UTC timestamp.
- The ticket document is never rewritten to record a redemption.
- Count checks and ledger insertion must be one atomic operation for the same authority/ticket pair. Concurrent callers sharing the same store must observe a serial order; no two commits may claim the same ordinal, and no limited/single-use allowance may be exceeded.
- The store must return the committed ordinal and remaining allowance from the same transaction that commits the entry.

### 2.3 Idempotency and duplicate presentation

A caller-provided or otherwise persisted redemption ID is the idempotency key for one logical redemption attempt.

- Repeating an attempt with the same redemption ID and identical stable request fields must not consume another use. The store returns the original committed result and receipt when that operation is already complete; the fresh per-call `checkedAt` is not part of the idempotency identity.
- Reusing a redemption ID with different authority, ticket digest, verifier, timestamp, or policy context is an identifier collision and must fail explicitly. It must not be silently treated as a new redemption.
- A new redemption ID for a ticket whose single/limited allowance is already exhausted returns a typed exhausted outcome.
- Duplicate receipt import is idempotent only when the canonical receipt and signer evidence match an existing entry. Conflicting content for an existing redemption identity must be reported, not overwritten.
- The implementation must define how an in-progress or interrupted signing/commit attempt is resumed. A crash must never cause a second quota decrement for the same redemption ID.

### 2.4 Redemption receipts

A successful redemption produces a separate signed receipt; the original ticket and its issuance proofs remain unchanged.

The V1 receipt payload is expected to bind at least:

- receipt schema and version;
- authority ID and ticket ID;
- canonical ticket payload digest;
- redemption ID and verifier/scanner ID;
- allocated ordinal and redemption timestamp;
- the usage-policy context needed to interpret the committed count; and
- the receipt signer's stable identity, key reference, fingerprint, and exact algorithm set.

The receipt uses a domain-separated canonical transcript and a Majik Signature V2 signature. Receipt signing is distinct from the ticket authority/issuer/staff/holder signature purposes. The receipt signer is the configured local verifier or redemption operator; its signature does not imply that the ticket authority countersigned the redemption. Consumers must authenticate receipt signers through an independently configured trust policy.

The store must durably retain the signed receipt before the redeemer reports success. The implementation must use a recoverable prepare/commit or equivalent design so ordinal allocation, receipt signing, and durable completion cannot produce an unreported successful use that is impossible to inspect or retry. An interrupted attempt may remain recoverable under its original redemption ID, but it must not silently allocate a second use.

Receipt export/import and receipt validation are part of the Phase 5 ledger boundary. Cross-authority synchronization policy and multi-ledger conflict resolution remain Phase 6 responsibilities.

## 3. Durable storage and coordination model

### 3.1 Reference local store

Provide a reference local durable adapter behind `RedemptionStore`. The adapter must:

- persist state across process restarts;
- atomically allocate ordinals and enforce signed usage limits;
- support multiple in-process callers and independent store instances opening the same supported backing store;
- use uniqueness constraints or equivalent guards for redemption identity and ticket ordinal;
- commit ledger data and receipt data before reporting success;
- detect malformed, truncated, or internally inconsistent ledger state and fail closed;
- never auto-reset, truncate, or silently replace a corrupted ledger; and
- expose an explicit, auditable recovery/export path rather than converting storage failure into an empty ledger.

The implementation PR must select a storage engine and supported runtime boundary after checking package compatibility and deployment behavior. A platform-specific adapter may be exported separately from the portable core. Do not add a mandatory database or native-binary dependency to the core API without documenting its installation and runtime implications.

### 3.2 Rollback and backup restore

- Ledger integrity checks should detect altered records, broken sequence links, duplicate ordinals, and incomplete writes.
- A hash chain or equivalent append-only integrity structure is tamper-evident, but it cannot by itself detect restoration of a complete older, internally valid backup.
- Detecting full snapshot rollback requires a checkpoint or monotonic high-water mark stored outside the rollbackable ledger (for example, an independently protected device/authority checkpoint).
- Backup restore must be an explicit operator action. The system must report the restored checkpoint/revision and any gap or conflict; it must never claim that a restored local copy has global currentness.
- Corruption, missing checkpoints, or unresolved rollback evidence must fail closed for redemption until an explicit recovery process establishes a trusted state.

### 3.3 Coordination scopes

| Deployment | Guarantee | Boundary |
| --- | --- | --- |
| Single device | Atomic usage enforcement | One durable local ledger |
| Multiple scanners sharing one local transactional store | Atomic usage enforcement within that store | Every scanner must use the same correctly coordinated backend |
| Independent offline scanners with pre-allocated quotas | Per-scanner enforcement within each assigned quota | Requires authenticated, non-overlapping quota allocation; quota issuance/distribution belongs to Phase 6 |
| Disconnected scanners with separate ledgers | No shared global count | The same copied ticket may be accepted once by each independent ledger |
| Synchronized deployments | Depends on authenticated merge and conflict rules | Cross-ledger reconciliation and optional network synchronization belong to Phase 6 |

A shared file path is not automatically a safe multi-machine coordination mechanism. The implementation must document which backing stores support concurrent processes and must not imply that a database file on an arbitrary network share provides transactional guarantees.

## 4. Implementation sequence

1. **Contract and state semantics (PR #24):** bind redemption to authority and canonical payload digest; carry the exact validity and usage snapshots; add stable, persistable attempts, one-based ordinals, idempotent replay and ID-conflict outcomes, and redemption-time validity checks. Define the receipt payload and signer port. The contract does not yet include a concrete store or receipt-signing implementation.
2. **Reference durable adapter:** implement the selected local storage adapter with transaction/uniqueness guarantees. Test independent instances, concurrent calls, process reopen, crash/interruption behavior, corruption, backup restore, and failure atomicity.
3. **Signed receipt lifecycle:** complete receipt signing, durable persistence, validation, idempotent export/import, and recovery of interrupted attempts. Add fixed canonical transcript vectors and signature-tampering tests.
4. **Integration and documentation:** expose the adapter through intentional package exports, update API/architecture/lifecycle/threat-model documentation, and publish deployment-specific coordination limits.

Do not mark a checklist item complete merely because its type or interface exists. Require implementation and passing test evidence.

## 5. Security and privacy boundaries

- Local atomicity is not global uniqueness.
- A local ledger is mutable state and is not a substitute for authority trust, revocation, or authenticated key lifecycle.
- A receipt proves that its configured signer signed a particular redemption statement; it does not independently prove that the scanner ran a correct verifier or that the scanner's local ledger was not rolled back.
- A signature/hash chain can expose tampering, but cannot protect a device whose storage and all checkpoints are restored together.
- A compromised scanner can bypass local policy or expose receipt data. Deployments must protect operator keys, store access, backups, and logs.
- Persist only fields required for audit and reconciliation. Do not copy display-only metadata or unnecessary holder personal data into the ledger or receipt.

## 6. Exit criteria

Phase 5 is complete only when:

- a reference durable store exists and the adapter's transaction scope is documented;
- single, limited, and unlimited policies behave as specified;
- concurrent requests cannot exceed the allowance within one coordination scope;
- exact retries are idempotent and redemption-ID collisions fail closed;
- ticket validity is checked at the redemption instant;
- signed receipts bind the ticket digest, authority, redemption ID, verifier, ordinal, timestamp, and receipt signer;
- receipt data and ledger state survive process restart and are persisted before success is returned;
- corruption, interrupted commits, backup restore, and rollback limitations have explicit tested outcomes;
- duplicate receipt import is safe and conflicts are surfaced; and
- the single-device, shared-store, pre-allocated-quota, and disconnected-scanner guarantees are documented without overclaiming.

## 7. Out of scope

Concrete authority roots, signed manifest/key-transition lifecycle, authority-signed quota allocation, revocation/status-feed distribution, synchronized multi-ledger conflict resolution, and operational CLI commands remain Phase 6/7. Phase 5 must not make any network service mandatory.
