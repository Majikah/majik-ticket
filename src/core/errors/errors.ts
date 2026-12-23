/**
 * Stable error categories for the MajikTicket public API.
 *
 * These codes describe library-level outcomes. Protocol-specific validation
 * codes may be added in later protocol versions without changing this base.
 */
export const MAJIK_TICKET_ERROR = Object.freeze({
  INVALID_TICKET: "INVALID_TICKET",
  INVALID_IDENTIFIER: "INVALID_IDENTIFIER",
  INVALID_POLICY: "INVALID_POLICY",
  INVALID_PROFILE_DATA: "INVALID_PROFILE_DATA",
  UNSUPPORTED_PROTOCOL_VERSION: "UNSUPPORTED_PROTOCOL_VERSION",
  UNSUPPORTED_CONTAINER_VERSION: "UNSUPPORTED_CONTAINER_VERSION",
  PROTOCOL_NOT_DETECTED: "PROTOCOL_NOT_DETECTED",
  AMBIGUOUS_PROTOCOL: "AMBIGUOUS_PROTOCOL",
  UNSUPPORTED_PROFILE: "UNSUPPORTED_PROFILE",
  UNSUPPORTED_EXTENSION: "UNSUPPORTED_EXTENSION",
  PROFILE_REGISTRATION_CONFLICT: "PROFILE_REGISTRATION_CONFLICT",
  INVALID_CBOR: "INVALID_CBOR",
  INVALID_JSON: "INVALID_JSON",
  INPUT_LIMIT_EXCEEDED: "INPUT_LIMIT_EXCEEDED",
  UNTRUSTED_AUTHORITY: "UNTRUSTED_AUTHORITY",
  UNAUTHORIZED_ISSUER: "UNAUTHORIZED_ISSUER",
  MISSING_REQUIRED_SIGNATURE: "MISSING_REQUIRED_SIGNATURE",
  INVALID_SIGNATURE: "INVALID_SIGNATURE",
  SIGNER_POLICY_NOT_SATISFIED: "SIGNER_POLICY_NOT_SATISFIED",
  UNSUPPORTED_ALGORITHM: "UNSUPPORTED_ALGORITHM",
  ALGORITHM_POLICY_MISMATCH: "ALGORITHM_POLICY_MISMATCH",
  INVALID_SEAL: "INVALID_SEAL",
  INVALID_FINALIZATION_ATTESTATION: "INVALID_FINALIZATION_ATTESTATION",
  NOT_YET_VALID: "NOT_YET_VALID",
  TICKET_EXPIRED: "TICKET_EXPIRED",
  TICKET_REVOKED: "TICKET_REVOKED",
  TICKET_NOT_ELIGIBLE: "TICKET_NOT_ELIGIBLE",
  PROFILE_CONTEXT_UNAVAILABLE: "PROFILE_CONTEXT_UNAVAILABLE",
  AUTHORITY_CONTEXT_FORKED: "AUTHORITY_CONTEXT_FORKED",
  REDEMPTION_EXHAUSTED: "REDEMPTION_EXHAUSTED",
  DUPLICATE_REDEMPTION: "DUPLICATE_REDEMPTION",
  REDEMPTION_STORE_ERROR: "REDEMPTION_STORE_ERROR",
  REDEMPTION_ID_CONFLICT: "REDEMPTION_ID_CONFLICT",
  TRUST_DATA_STALE: "TRUST_DATA_STALE",
  PROVIDER_UNAVAILABLE: "PROVIDER_UNAVAILABLE",
  OPERATION_NOT_IMPLEMENTED: "OPERATION_NOT_IMPLEMENTED",
  REDEMPTION_NOT_AUTHORIZED: "REDEMPTION_NOT_AUTHORIZED",
} as const);

/** Stable machine-readable error codes returned by MajikTicket operations. */
export type MajikTicketErrorCode =
  (typeof MAJIK_TICKET_ERROR)[keyof typeof MAJIK_TICKET_ERROR];

/** Base error carrying a stable machine-readable code and optional field. */
export class MajikTicketError extends Error {
  readonly code: MajikTicketErrorCode;
  readonly field?: string;
  readonly details?: Readonly<Record<string, unknown>>;

  constructor(
    code: MajikTicketErrorCode,
    message: string,
    options: {
      field?: string;
      details?: Readonly<Record<string, unknown>>;
      cause?: unknown;
    } = {},
  ) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.field = options.field;
    this.details = options.details ? Object.freeze({ ...options.details }) : undefined;
  }

  /** Safe machine-readable projection; it deliberately excludes the cause. */
  toJSON(): Readonly<Record<string, unknown>> {
    return Object.freeze({
      name: this.name,
      code: this.code,
      message: this.message,
      ...(this.field ? { field: this.field } : {}),
      ...(this.details ? { details: this.details } : {}),
    });
  }
}

/** Error for malformed domain input or violated model invariants. */
export class MajikTicketValidationError extends MajikTicketError {
  constructor(
    message: string,
    field?: string,
    code: MajikTicketErrorCode = MAJIK_TICKET_ERROR.INVALID_TICKET,
    cause?: unknown,
  ) {
    super(code, message, { field, cause });
  }
}

/** Error raised when no protocol handler is registered for a detected version. */
export class UnsupportedProtocolVersionError extends MajikTicketError {
  constructor(format: string, version: number) {
    super(
      MAJIK_TICKET_ERROR.UNSUPPORTED_PROTOCOL_VERSION,
      `Unsupported ${format} protocol version: ${version}`,
      { details: { format, version } },
    );
  }
}

/** Error raised when a container version is not supported for a known protocol. */
export class UnsupportedContainerVersionError extends MajikTicketError {
  constructor(format: string, protocolVersion: number, containerVersion: number) {
    super(
      MAJIK_TICKET_ERROR.UNSUPPORTED_CONTAINER_VERSION,
      `Unsupported ${format} container version ${containerVersion} for protocol version ${protocolVersion}.`,
      { details: { format, protocolVersion, containerVersion } },
    );
  }
}

/** Error raised when a profile is unknown and marked as critical. */
export class UnsupportedProfileError extends MajikTicketError {
  constructor(profileId: string, version: number) {
    super(
      MAJIK_TICKET_ERROR.UNSUPPORTED_PROFILE,
      `Unsupported critical ticket profile: ${profileId}@${version}`,
      { details: { profileId, version } },
    );
  }
}

/** Error raised when a critical extension has no registered handler. */
export class UnsupportedExtensionError extends MajikTicketError {
  constructor(namespace: string, name: string, version: number) {
    super(
      MAJIK_TICKET_ERROR.UNSUPPORTED_EXTENSION,
      "Unsupported critical ticket extension: " + namespace + "/" + name + "@" + version,
      { details: { namespace, name, version } },
    );
  }
}

/** Explicit outcome for a scaffolded operation without an implementation. */
export class OperationNotImplementedError extends MajikTicketError {
  constructor(operation: string) {
    super(
      MAJIK_TICKET_ERROR.OPERATION_NOT_IMPLEMENTED,
      `The ${operation} operation is not implemented in this phase.`,
      { details: { operation } },
    );
  }
}

/** Error raised when a required injected provider or adapter is absent. */
export class ProviderUnavailableError extends MajikTicketError {
  constructor(provider: string, cause?: unknown) {
    super(
      MAJIK_TICKET_ERROR.PROVIDER_UNAVAILABLE,
      `Required provider is unavailable: ${provider}`,
      { details: { provider }, cause },
    );
  }
}

/** Error raised when protocol header detection cannot be completed safely. */
export class ProtocolDetectionError extends MajikTicketError {
  constructor(message: string, code: MajikTicketErrorCode = MAJIK_TICKET_ERROR.PROTOCOL_NOT_DETECTED) {
    super(code, message);
  }
}

/** Error raised when a trust-dependent operation cannot establish its trust input. */
export class TicketTrustError extends MajikTicketError {
  constructor(message: string, code: MajikTicketErrorCode = MAJIK_TICKET_ERROR.UNTRUSTED_AUTHORITY) {
    super(code, message);
  }
}

/** Error raised when a redemption precondition or store operation fails. */
export class TicketRedemptionError extends MajikTicketError {
  constructor(
    message: string,
    code: MajikTicketErrorCode = MAJIK_TICKET_ERROR.REDEMPTION_STORE_ERROR,
    cause?: unknown,
  ) {
    super(code, message, { cause });
  }
}
