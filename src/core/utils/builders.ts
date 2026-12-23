import { MajikTicketFactory } from "../services/factory.js";
import type { MajikTicketFactoryOptions } from "../services/factory.js";
import type { TicketDraftInput, TicketMetadata } from "../domain/types.js";
import type { TicketProfileId } from "../domain/profiles.js";
import type { MajikTicketDraft } from "../domain/draft.js";

/**
 * Create an unsigned, validated ticket draft using the same factory used by
 * the MajikTicket orchestrator. Identifier, clock, and profile-registry
 * dependencies remain explicitly injectable through the options argument.
 */
export function createTicketDraft<
  P extends TicketProfileId,
  TMetadata extends TicketMetadata = TicketMetadata,
>(
  input: TicketDraftInput<P, TMetadata>,
  options: MajikTicketFactoryOptions = {},
): MajikTicketDraft<P, TMetadata> {
  return new MajikTicketFactory(options).createDraft(input);
}

/**
 * Reuse the canonical MJKTIX V1 signing transcript and digest implementations.
 * The existing typed document-data and profile-registry requirements apply.
 */
export {
  buildCanonicalTicketPayloadBytes,
  buildCanonicalTicketPayloadDigest,
} from "../protocol/v1/wire.js";
