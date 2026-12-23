# Node Metadata Refresh Live HTTPS Integration Tests Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Node Metadata Refresh Live HTTPS Integration Tests.
**Architecture:** Use local loopback HTTP/HTTPS servers, a test CA, and an internal-only transport test seam to exercise real sockets, TLS identity checks, direct routing, abort behavior, redirects, and streamed limits without relaxing production defaults.
**Tech Stack:** TypeScript 6, Node.js >=22.12.0, NodeNext, Vitest 5, existing MajikTicket dependencies.
**Spec:** docs/superpowers/specs/2026-12-23-node-metadata-live-https-design.md

## Global Constraints

- Preserve all existing ticket features, protocol behavior, cryptographic requirements, error semantics, and security boundaries.
- MJKTIX V1 canonical CBOR and JSON compatibility must not change.
- Core must not import adapters, CLI, Node-only modules, or runtime-specific dependencies.
- Shared behavior must have one authoritative implementation; utility APIs must delegate rather than duplicate.
- Preserve root and existing `./cli`, `./cbor`, and `./node` package entry points.
- New `./utils` export targets must be exactly `./dist/core/utils/index.d.ts` and `./dist/core/utils/index.js` for types/import/default.
- Public inspection must state that verification was not performed and the document remains unverified.
- Do not add pretend migration/upgrade support while only MJKTIX V1 is implemented.
- Node HTTPS production security defaults must not be weakened to make local integration tests possible.

## Review Focus

- Import-cycle and package-boundary regressions caused by moving domain/protocol/services into core.
- Different canonical timestamp precision rules accidentally collapsed during DRY extraction.
- Metadata cloning losing its special handling for `MajikMoney` or mutable `Uint8Array` values.
- Root/CLI/Node/CBOR imports or declaration outputs broken by changed source paths.
- Inspection results implying authenticity or current eligibility when only structural parsing has occurred.

---

## Planned PR

### PR 5: Live HTTPS integration coverage

**Files:**
- Create: `test/integration/node-metadata-refresh-provider.integration.test.ts`
- Create: `test/fixtures/tls/metadata-test-ca.pem` and corresponding local-only server certificate/key fixtures, or generate equivalent short-lived fixtures during test setup.
- Create/modify: an internal-only transport construction seam under `src/adapters/` if required. Do not re-export it from `src/adapters/index.ts`, `src/index.ts`, `src/node/index.ts`, or package exports.
- Modify: `package.json` to add `test:integration`; update CI workflow only if the existing CI structure supports an independent Node matrix job.
- Preserve: `test/node/metadata-refresh-provider.test.ts` mocked unit tests.

**Interfaces:**
- Public `NodeMetadataRefreshProvider` constructor and `fetchOne` contract remain unchanged.
- Production provider dependencies remain fixed to the real DNS resolver, production public-address classifier, system trust roots, strict hostname verification, connected-peer comparison, direct agent, empty proxy environment, bounded streaming, and manual redirects.
- Any test-only injection for loopback resolution, local test CA, or peer simulation is internal to the test harness and unreachable via public SDK exports.
- Integration suite is deterministic and requires no external internet.

- [ ] **Step 1: Design the test seam.** Identify the smallest internal dependency boundary around DNS lookup, address classification, TLS CA material, and Agent/socket creation. Keep production defaults constant and inaccessible to consumers.
- [ ] **Step 2: Add the local HTTPS fixture.** Create an ephemeral loopback server with SAN `metadata-refresh.test`, a test CA trusted only by the test transport, and a second untrusted certificate for negative cases. Verify fixture validity before using it.
- [ ] **Step 3: Add live DNS/pinning tests.** Exercise real HTTPS sockets while the injected resolver maps the test host to loopback. Assert the resolver is called once, the agent lookup callback uses the original pinned address, subsequent resolver changes cannot redirect the socket, mixed unsafe answers reject before connection, and a peer mismatch rejects.
- [ ] **Step 4: Add TLS identity tests.** Prove matching hostname/SAN and trusted chain succeed; wrong hostname and untrusted chain fail; actual connected peer matches pinned address; TLS certificate validation remains enabled.
- [ ] **Step 5: Add proxy isolation test.** Start a local proxy trap, set proxy environment variables, make a request, and assert origin receives it directly while proxy receives no request. Restore every environment variable in teardown.
- [ ] **Step 6: Add cancellation and redirect tests.** Abort an actual in-flight request after server acceptance and assert socket closure/provider settlement. Return a redirect and assert provider reports it without requesting the second endpoint.
- [ ] **Step 7: Add streamed-limit tests.** Send chunked response data without `Content-Length`; assert below-limit bytes succeed and the first over-limit chunk terminates the response and rejects without buffering the remainder.
- [ ] **Step 8: Add teardown and failure-path checks.** Ensure server close, agent/socket cleanup, timers, temporary files, and environment restoration run even after assertion failure.
- [ ] **Step 9: Add test command and CI coverage.** Add `npm run test:integration`; run general live transport tests on Node.js `22.12.0` and the current CI runtime. Run the proxy-environment assertion on Node.js `22.21.0` or newer because Node added `https.Agent({ proxyEnv })` support in `22.21.0`; do not raise the package engine floor. Keep `npm test` as the unit suite.
- [ ] **Step 10: Run full verification.** `npm run typecheck`, `npm test`, `npm run test:integration`, `npm run build`, `npm run test:package`. Expected: existing mocks and all live security scenarios pass with no external network use.
- [ ] **Step 11: Update Phase 7 records.** Mark live HTTPS/DNS-rebinding integration coverage complete in `CHECKLIST.md` and update `docs/PHASE_7_PLAN.md`, `docs/ARCHITECTURE.md`, and `README.md` with the exact evidence and any limitations.
- [ ] **Step 12: Commit.** `git add src test package.json docs CHECKLIST.md README.md && git commit -m "test: add live metadata HTTPS integration coverage"`.

## Review Focus

- The local test seam cannot be configured by an ordinary package consumer or change production security defaults.
- Test CA trust is scoped to the test transport; global trust stores and process environment are not permanently mutated.
- A DNS rebinding test proves the network destination does not change after resolution, rather than merely asserting a mocked lookup callback.
- The TLS tests cover both trust-chain and SAN/hostname failures using actual handshakes.
- Proxy tests prove actual network routing and restore environment values after completion.
- Streaming-limit tests use chunked responses without `Content-Length` and verify the server-side connection is terminated once the ceiling is crossed.
