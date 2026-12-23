/** Node.js-only adapters for the MajikTicket protocol. */
export { FileRedemptionStore } from "../adapters/file-redemption-store.js";
export type {
  FileRedemptionStoreOptions,
  FileRedemptionStoreImportOptions,
} from "../adapters/file-redemption-store.js";
export {
  NodeMetadataRefreshProvider,
  isPublicMetadataAddress,
} from "../adapters/node-metadata-refresh-provider.js";
