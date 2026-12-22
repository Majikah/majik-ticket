import { describe, expect, it } from "vitest";
import { MAJIK_TICKET_ERROR, MajikTicketError, OperationNotImplementedError } from "../../src/errors/errors.js";

describe("MajikTicket errors", () => {
  it("exposes stable machine-readable codes and safe JSON output", () => {
    const error = new MajikTicketError(MAJIK_TICKET_ERROR.INVALID_TICKET, "Ticket is invalid.", { field: "ticketId" });
    expect(error.toJSON()).toMatchObject({ code: "INVALID_TICKET", field: "ticketId" });
  });

  it("uses an explicit not-implemented result for scaffolded operations", () => {
    expect(new OperationNotImplementedError("ticket verification").code)
      .toBe(MAJIK_TICKET_ERROR.OPERATION_NOT_IMPLEMENTED);
  });
});
