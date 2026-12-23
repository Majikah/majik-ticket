import { describe, expect, it } from "vitest";
import { TicketProfileRegistry, createDefaultTicketProfileRegistry } from "../../src/core/profiles/registry.js";
import { UnsupportedProfileError } from "../../src/core/errors/errors.js";

describe("TicketProfileRegistry", () => {
  it("registers the six built-in ticket profiles", () => {
    expect(createDefaultTicketProfileRegistry().list()).toHaveLength(6);
  });

  it("rejects duplicate profile/version registrations", () => {
    const registry = new TicketProfileRegistry();
    const handler = { id: "custom" as never, version: 1, validate: () => undefined };
    registry.register(handler);
    expect(() => registry.register(handler)).toThrow();
  });

  it("rejects unknown critical profiles but permits explicitly non-critical opaque data", () => {
    const registry = createDefaultTicketProfileRegistry();
    expect(() => registry.validate({ id: "custom" as never, version: 1 }, {})).toThrow(UnsupportedProfileError);
    expect(() => registry.validate({ id: "custom" as never, version: 1, critical: false }, { opaque: true })).not.toThrow();
  });
});
