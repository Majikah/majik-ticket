import { NodeMetadataRefreshProviderTransport } from "./internal/node-metadata-refresh-provider-transport.js";

/** Node.js-only adapters for the MajikTicket protocol. */
export class NodeMetadataRefreshProvider extends NodeMetadataRefreshProviderTransport {
  constructor() {
    super();
  }
}

export { isPublicMetadataAddress } from "./internal/node-metadata-refresh-provider-transport.js";

Object.freeze(NodeMetadataRefreshProvider.prototype);
Object.freeze(NodeMetadataRefreshProvider);
