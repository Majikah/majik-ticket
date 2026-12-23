import { describe, expect, it } from "vitest";
import { MAJIK_TICKET_ERROR, MajikTicketError, OperationNotImplementedError, UnsupportedExtensionError } from "../../src/core/errors/errors.js";

describe("MajikTicket errors", () => {
  it("exposes stable machine-readable codes and safe JSON output", () => {
    const error = new MajikTicketError(MAJIK_TICKET_ERROR.INVALID_TICKET, "Ticket is invalid.", { field: "ticketId" });
    expect(error.toJSON()).toMatchObject({ code: "INVALID_TICKET", field: "ticketId" });
  });

  it("reports unsupported critical extensions with stable context", () => {
    const error = new UnsupportedExtensionError("vendor.example", "gate-policy", 2);
    expect(error.toJSON()).toMatchObject({
      code: MAJIK_TICKET_ERROR.UNSUPPORTED_EXTENSION,
      details: { namespace: "vendor.example", name: "gate-policy", version: 2 },
    });
  });

  it("uses an explicit not-implemented result for scaffolded operations", () => {
    expect(new OperationNotImplementedError("ticket verification").code)
      .toBe(MAJIK_TICKET_ERROR.OPERATION_NOT_IMPLEMENTED);
  });
});
