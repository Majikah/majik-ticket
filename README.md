# MajikTicket

**A CBOR-first, offline-first ticket protocol and TypeScript SDK for cryptographically verifiable tickets.**

[![Developed by Zelijah](https://img.shields.io/badge/Developed%20by-Zelijah-red?logo=github&logoColor=white&style=for-the-badge)](https://thezelijah.world) ![GitHub Sponsors](https://img.shields.io/github/sponsors/jedlsf?style=for-the-badge&label=Sponsors&link=https%3A%2F%2Fgithub.com%2Fsponsors%2Fjedlsf)

![npm](https://img.shields.io/npm/v/@majikah/majik-ticket) ![npm downloads](https://img.shields.io/npm/dm/@majikah/majik-ticket) [![Socket Badge](https://badge.socket.dev/npm/package/@majikah/majik-ticket)](https://badge.socket.dev/npm/package/@majikah/majik-ticket) [![License](https://img.shields.io/badge/License-Apache_2.0-blue.svg)](https://opensource.org/licenses/Apache-2.0) ![TypeScript](https://img.shields.io/badge/TypeScript-Ready-blue)

[![IANA MJKTIX](https://img.shields.io/badge/IANA-vnd.majikah.mjktix-green?style=for-the-badge)](https://www.iana.org/assignments/media-types/application/vnd.majikah.mjktix)


MajikTicket provides a portable ticket format and the building blocks to issue, verify, present, and redeem tickets. It is designed for event admission and other applications that need signed, portable entitlements without making the ticket format depend on one ticketing platform.

The SDK supports event-entry, queue, boarding, reservation, claim, and access-pass profiles. Applications can add their own versioned profiles while keeping protocol parsing and validation separate from application-specific decisions.

## What it provides

- **Portable ticket documents.** MJKTIX V1 uses deterministic CBOR, strict version dispatch, bounded parsing, and a defined authenticated payload.
- **Multiple signer roles.** Authority and issuer signatures are mandatory. Event owners can require staff co-signatures and, where the holder key is available to the issuer workflow, holder acceptance.
- **Event entitlements.** Event-entry@1 supports in-person, online, and hybrid attendance, date- or session-based access, party size, seat assignments, and signed inclusions.
- **Independent verification.** Applications provide authority trust, authenticated signer rosters, ticket-status evidence, holder identity, and their own admission rules.
- **Separate redemption.** A durable redemption store enforces the signed ticket-wide use allowance and returns signed receipts. Verification alone does not reserve or consume a use.
- **Receipt reconciliation.** Merge and synchronize committed signed receipts through an application-supplied, authenticated transport. This does not provide global atomic redemption or per-date/per-session quotas.
- **Explicit V1 limits.** Date/session access and inclusion redemption schedules are signed claims, but V1 does not maintain separate consumed counters per date, session, or inclusion.
- **Node.js integrations.** Optional adapters include a local file-backed redemption store and a bounded HTTPS metadata-refresh provider.
- **A service-backed CLI.** The CLI delegates key resolution and deployment trust to an operator-owned local provider module.

## Install

MajikTicket requires Node.js **22.12.0 or newer**.

Once the package is published to the npm registry:

~~~sh
npm install @majikah/majik-ticket
~~~

For key management, the companion Majik Key package is:

~~~sh
npm install @majikah/majik-key
~~~

The repository's package version is not proof that a registry release is available. Check the published registry version before using these commands in a production installation.

[![Full CLI guide](https://img.shields.io/badge/Read_the_Full_CLI_Guide-EA7F05?style=for-the-badge)](./CLI_README.md)


## Start here

| I need to… | Read |
| --- | --- |
| Install the SDK and build an organizer or scanner integration | [Installation guide](INSTALLATION_GUIDE.md) |
| Find exported classes, types, interfaces, methods, and their responsibilities | [API reference](API_REFERENCE.md) |
| Configure and operate the command-line tools | [CLI guide](CLI_README.md) |
| Understand security assumptions and report a vulnerability | [Security policy](SECURITY.md) |
| Read the normative ticket format and protocol rules | [MJKTIX specification](MJKTIX_SPEC.md) |
| Review the first major release | [Changelog](CHANGELOG.md) |
| Integrate event-domain libraries such as MajikEvent | [MajikEvent integration guide](MAJIK_EVENT_README.md) |
| Contribute changes | [Contributing](CONTRIBUTING.md) |

## A small example

The profile helper supplies the event-entry profile descriptor and signs the attendance mode as part of the event entitlement. The configured issuer service still has to complete the required signing steps.

~~~ts
import { MajikTicket } from "@majikah/majik-ticket";

// Assume sdk is configured with your authority, signer, and issuer providers
// as shown in the installation guide.
const sdk = await createConfiguredTicketSdk();

const pending = await sdk.issueInPersonEvent({
  authorityId,
  issuerId,
  validity: { expiresAt: "2027-04-02T23:59:59.999Z" },
  usage: { mode: "single" },
  signingPolicy,
  profileData: {
    eventId,
    scheduleRevisionAtIssue: 1,
    access: {
      mode: "dates",
      timeZone: "Asia/Manila",
      dates: ["2027-04-01"],
    },
    partySize: 1,
  },
});

// Issue methods return a pending handle. Finalize after required proofs exist.
const ticket = await sdk.issuer.finalize(pending);
const ticketBytes = await sdk.serialize(ticket);
~~~

See the [installation guide](INSTALLATION_GUIDE.md) for the complete signer, trust, organizer, and scanner setup. A default MajikTicket instance can create and parse drafts, but it does not create signing keys, provision authority trust, or configure admission policy for an application.

## Important boundaries

- **Parsing is not verification.** Parsed documents begin unverified. Verify the proof bundle against independently provisioned authority and signer trust.
- **Verification is not redemption.** A valid verification result does not establish that a single-use or limited-use allowance remains.
- **Ticket claims are not scanner configuration.** For event admission, compare the signed event ID with the expected event ID loaded from trusted scanner configuration.
- **Trust data does not authenticate itself.** Public keys or trust bundles carried by a ticket cannot become their own trust anchor. Provision the root anchor and rollback checkpoint out of band.
- **Offline verification has a freshness limit.** A disconnected scanner can only know about the latest authenticated status, authority, and context information provisioned to it.
- **Bearer tickets can be copied.** Separate offline redemption ledgers cannot guarantee globally unique admission. Use coordinated storage or an explicit reconciliation design.
- **Display metadata is not a signed entitlement.** Event names, images, venue labels, and display references are for presentation. Use profile claims and authenticated authority updates for decisions.
- **Expiry is immutable.** An authority-context update cannot extend the signed expiry time. Issue a replacement ticket when access must continue beyond it.

## Runtime and package exports

The root package export is designed to remain portable. Node-specific facilities are available from the **@majikah/majik-ticket/node** subpath. The package also exposes **@majikah/majik-ticket/cli**, **@majikah/majik-ticket/cbor**, and **@majikah/majik-ticket/utils**.

The CLI registers **mjktix** and **majik-ticket** executables. It does not generate cryptographic keys. Generate and protect keys with Majik Key, then expose them to the CLI through an operator-owned provider module using opaque references.

## Project scope

MajikTicket is a protocol and SDK. It is not a ticket marketplace, payment processor, identity provider, certificate authority, trusted clock, inventory service, or cloud synchronization product. Event creation, scheduling, payments, inventory, attendee accounts, and online meeting access belong in the application or a higher-level integration such as MajikEvent.

No operation should report success until its underlying operation has completed and its result has been checked.

---

## License

[Apache-2.0](LICENSE) — free for personal and commercial use.

---

## Author

Developed by **Josef Elijah Fabian (Zelijah)** | [Majikah Solutions OPC](https://majikah.solutions/about)

**Developer**: [Josef Elijah Fabian](https://github.com/jedlsf)

**GitHub**: [https://github.com/Majikah](https://github.com/Majikah)

**Project Repository**: [MajikTicket](https://github.com/Majikah/majik-ticket)

---

## Contact

- **Business Email**: [business@majikah.solutions](mailto:business@majikah.solutions)
- **Official Website**: [https://www.thezelijah.world](https://www.thezelijah.world)
- **Majikah Ecosystem**: [https://majikah.solutions](https://majikah.solutions)


