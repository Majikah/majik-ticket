# MajikTicket Live HTTPS Metadata Refresh Integration Tests

**Status:** Approved scope addition
**Date:** 2026-12-23
**Target:** `Majikah/majik-ticket`

## Intent

Complete the remaining Phase 7 live transport validation for `NodeMetadataRefreshProvider`. The current provider has security-focused unit tests that mock DNS and HTTPS internals. Add deterministic integration tests that exercise real DNS-resolution callbacks, TCP sockets, TLS handshakes, HTTP streaming, cancellation, and redirect behavior against local test infrastructure.

This work belongs in a dedicated follow-on PR after the `src/core` consolidation, so the tests validate the final adapter boundary. It must not block or be mixed into the core-relocation changes.

## Goals

The live integration suite must exercise:

1. DNS pinning and rebinding resistance: resolve the destination once, reject unsafe/mixed address answers, pin the selected address for the socket, and prove no later lookup can silently change the destination.
2. TLS hostname, certificate-chain, SNI, and connected-peer validation using actual TLS sockets.
3. Environment-proxy bypass: set proxy variables to a local trap endpoint and prove the provider connects directly to the intended destination.
4. Cancellation and redirect boundaries: abort a real in-flight request and prove redirect responses are surfaced without the transport following them.
5. Streamed response-size enforcement when the server does not provide a trustworthy `Content-Length`, proving the connection is stopped when the configured ceiling is crossed.

## Non-goals

- No external internet dependency in the automated suite.
- No production relaxation for private, loopback, link-local, reserved, or mixed DNS results.
- No caller-configurable TLS disablement, proxy routing, arbitrary headers, HTTP methods, or automatic redirects.
- No change to the metadata refresh service's authority-origin trust rules or original-document fallback semantics.
- No replacement of the existing mocked unit tests; unit and live integration coverage are complementary.

## Test architecture

- Use local ephemeral HTTPS and HTTP servers bound to loopback only.
- Use test-only certificate fixtures or a generated local test CA with a server certificate whose SAN matches the test hostname. Include a second untrusted certificate/CA for rejection cases.
- Exercise the same transport implementation used by `NodeMetadataRefreshProvider`. If loopback and test-CA support requires seams, place them in an internal test-support/factory path that is not exported from the public package and is not configurable through the public provider constructor.
- Production construction must continue to use the real DNS resolver, production public-address filter, Node's trusted CA set, strict hostname validation, peer-address comparison, and an empty proxy environment.
- Keep the test seam minimal and document that it exists solely to route a local test hostname to a loopback listener and trust the test CA; it must not make insecure behavior reachable through normal package APIs.
- The production address classifier remains separately covered by the existing unit matrix. Integration tests must not alter or weaken its rules.
- Tests must clean up servers, agents, sockets, environment variables, timers, and temporary files in `finally`/test teardown paths.

## Required scenarios and evidence

### DNS pinning and rebinding

- Verify all returned DNS answers are checked; a mixed public/private answer set rejects before any connection.
- Verify the selected address is supplied by the agent's lookup callback rather than a second resolver call.
- Simulate a resolver whose later answer changes and prove the connection remains pinned to the first validated address.
- Verify a connected socket whose peer differs from the pinned address is rejected.

### TLS identity

- A trusted test certificate with matching SAN and SNI succeeds.
- A certificate with the wrong hostname fails.
- An untrusted certificate chain fails.
- A successful connection's actual peer address matches the pinned address.
- TLS verification remains enabled; there is no `rejectUnauthorized: false` path.

### Proxy isolation

- Set `HTTPS_PROXY`, `https_proxy`, `HTTP_PROXY`, `ALL_PROXY`, and applicable `NO_PROXY` values to a local proxy trap.
- Prove the intended local HTTPS server receives the request and the proxy trap receives none.
- Restore the original environment exactly after every test.

### Cancellation and redirect behavior

- Abort after the server accepts a real request and confirm the request/socket is terminated and the provider settles with an abort error.
- Return an HTTP redirect to a second local endpoint; `fetchOne` must report the redirect and must not contact the second endpoint.
- Retain existing service-level coverage that revalidates each redirect hop independently against authority-scoped trust.

### Streaming limits

- Stream a response in multiple chunks without a `Content-Length` header.
- Ensure total bytes just below the configured ceiling are accepted.
- Ensure the first chunk taking the response over the ceiling aborts/destroys the response and rejects.
- Ensure a large or endless response cannot continue to be buffered after the limit is crossed.

## Runtime and execution

- Preserve the declared Node.js floor of `>=22.12.0`.
- Node documents `https.Agent({ proxyEnv })` support as added in Node.js `22.21.0`; therefore run the general live transport suite on the full supported floor, but run the environment-proxy behavior assertion on Node.js `22.21.0` or newer. Do not raise the package engine floor solely for this test.
- Add a dedicated `test:integration` command for the local live transport suite; retain `npm test` as the fast/unit suite unless repository CI conventions make a separate job more appropriate.
- Run the integration suite on the minimum supported Node.js runtime and the current CI runtime.
- Avoid timing-only assertions where socket/server events can provide deterministic synchronization.
- Do not introduce a runtime dependency. Any test-only dependency must be justified and must not be shipped in runtime dependencies.

## Acceptance

The integration suite demonstrates the actual socket/TLS/stream behavior, not only the values passed to mocked functions. All existing mocked unit tests and the full package validation continue to pass. Any required internal test seam is absent from public package exports and cannot be configured by ordinary SDK consumers.
