/**
 * Small deterministic PRNG for bounded, reproducible adversarial test campaigns.
 * It is intentionally test-only and does not provide cryptographic randomness.
 */
export function createSeededRandom(seed: number): () => number {
  if (!Number.isSafeInteger(seed)) throw new TypeError("Seed must be a safe integer.");
  let state = seed >>> 0;
  if (state === 0) state = 0x9e3779b9;

  return () => {
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    return state >>> 0;
  };
}
