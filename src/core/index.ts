/**
 * Portable MajikTicket SDK core.
 *
 * This barrel intentionally excludes adapters, CLI commands, and Node-only
 * runtime integrations. Applications compose those facilities at the edges.
 */
export * from "./cbor/index.js";
export { MajikTicket } from "./majik-ticket.js";
export type { MajikTicketOptions } from "./majik-ticket.js";

export * from "./errors/index.js";
export * from "./identity/index.js";
export * from "./domain/index.js";
export * from "./validation/index.js";
export * from "./ports/index.js";
export * from "./profiles/index.js";
export * from "./protocol/index.js";
export * from "./services/index.js";
export * from "./utils/index.js";
// These names are also exported by the V1 protocol barrel; the explicit
// utility re-exports keep the curated utils surface as the canonical binding.
export {
  buildCanonicalTicketPayloadBytes,
  buildCanonicalTicketPayloadDigest,
} from "./utils/index.js";
