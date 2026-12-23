import { describe, expect, it } from "vitest";
import { MajikTicketError } from "../../src/core/errors/errors.js";
import { parseStrictJsonText, snapshotJsonValue } from "../../src/core/validation/strict-json.js";
import { createSeededRandom } from "./seeded-random.js";

const CAMPAIGN_SEED = 0x51a7ed42;
const CAMPAIGN_SAMPLES = 256;

describe("bounded seeded untrusted-input campaigns", () => {
  it("keeps strict JSON parsing deterministic and within typed failure boundaries", () => {
    const next = createSeededRandom(CAMPAIGN_SEED);
    const alphabet = "{}[],:" + String.fromCharCode(92, 34) + "truefalsnul0123456789eE+-. abcXYZ" + String.fromCharCode(9, 10);
    const validSeeds = [
      '{"id":"ticket-1","items":[1,2,3]}',
      '{"nested":{"enabled":true,"label":"MajikTicket"}}',
      '[null,false,0,"text",{"value":24}]',
      '"ordinary string"',
    ];

    const inputs: string[] = [...validSeeds];
    for (let sample = 0; sample < CAMPAIGN_SAMPLES; sample += 1) {
      if (sample % 3 === 0) {
        const source = validSeeds[next() % validSeeds.length]!;
        let candidate = source;
        const mutations = 1 + (next() % 3);
        for (let mutation = 0; mutation < mutations; mutation += 1) {
          const position = next() % (candidate.length + 1);
          const operation = next() % 3;
          const character = alphabet[next() % alphabet.length]!;
          if (operation === 0 && candidate.length > 0) {
            candidate = candidate.slice(0, Math.min(position, candidate.length - 1)) +
              candidate.slice(Math.min(position, candidate.length - 1) + 1);
          } else if (operation === 1) {
            candidate = candidate.slice(0, position) + character + candidate.slice(position);
          } else if (candidate.length > 0) {
            candidate = candidate.slice(0, Math.min(position, candidate.length - 1)) +
              character + candidate.slice(Math.min(position, candidate.length - 1) + 1);
          }
        }
        inputs.push(candidate);
      } else {
        const length = next() % 80;
        let candidate = "";
        for (let index = 0; index < length; index += 1) {
          candidate += alphabet[next() % alphabet.length]!;
        }
        inputs.push(candidate);
      }
    }

    for (const candidate of inputs) {
      try {
        const parsed = parseStrictJsonText(candidate);
        expect(() => snapshotJsonValue(parsed)).not.toThrow();
      } catch (error) {
        expect(error).toBeInstanceOf(MajikTicketError);
      }
    }
  });

  it("rejects seeded hostile JavaScript object shapes without invoking accessors", () => {
    const next = createSeededRandom(CAMPAIGN_SEED ^ 0xa5a5a5a5);

    for (let sample = 0; sample < 96; sample += 1) {
      let getterCalls = 0;
      const input: Record<string, unknown> = {
        recordId: "record-" + sample,
        nested: { label: "generated-" + next(), values: [next() % 100, next() % 100] },
      };

      switch (sample % 6) {
        case 0: {
          const nested = input.nested as Record<string, unknown>;
          Object.defineProperty(nested, "unsafe", {
            enumerable: true,
            get() {
              getterCalls += 1;
              return next();
            },
          });
          break;
        }
        case 1:
          Object.defineProperty(input, Symbol("hidden-" + sample), {
            enumerable: true,
            value: next(),
          });
          break;
        case 2:
          input.items = new Array(1 + (next() % 8));
          break;
        case 3:
          (input.nested as Record<string, unknown>).cycle = input;
          break;
        case 4:
          Object.defineProperty(input, "hidden", {
            enumerable: false,
            value: next(),
          });
          break;
        case 5:
          input.nested = Object.assign(
            Object.create({ inherited: true }) as Record<string, unknown>,
            { value: next() },
          );
          break;
      }

      expect(() => snapshotJsonValue(input)).toThrow(MajikTicketError);
      expect(getterCalls).toBe(0);
    }
  });

  it("continues to accept seeded bounded JSON data trees", () => {
    const next = createSeededRandom(CAMPAIGN_SEED ^ 0x3c6ef372);

    for (let sample = 0; sample < 96; sample += 1) {
      const input = {
        recordId: "valid-" + sample,
        enabled: next() % 2 === 0,
        metadata: {
          revision: next() % 10_000,
          labels: Array.from({ length: next() % 8 }, (_, index) => "label-" + index + "-" + next()),
        },
      };
      expect(snapshotJsonValue(input)).toEqual(input);
    }
  });
});
