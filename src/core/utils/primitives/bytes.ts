/** Return a detached concatenation of two byte sequences. */
export function concatBytes(prefix: Uint8Array, payload: Uint8Array): Uint8Array {
  const result = new Uint8Array(prefix.byteLength + payload.byteLength);
  result.set(prefix, 0);
  result.set(payload, prefix.byteLength);
  return result;
}

/** Copy the visible bytes from a Uint8Array view or an ArrayBuffer. */
export function copyBytes(input: Uint8Array | ArrayBuffer): Uint8Array {
  return input instanceof Uint8Array ? Uint8Array.from(input) : new Uint8Array(input.slice(0));
}
