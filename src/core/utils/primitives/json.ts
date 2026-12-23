/** Report the first unpaired UTF-16 surrogate, preserving its direction. */
export function unicodeSurrogateIssue(value: string): "high" | "low" | undefined {
  for (let index = 0; index < value.length; index += 1) {
    const unit = value.charCodeAt(index);
    if (unit >= 0xd800 && unit <= 0xdbff) {
      const next = value.charCodeAt(index + 1);
      if (!(next >= 0xdc00 && next <= 0xdfff)) return "high";
      index += 1;
    } else if (unit >= 0xdc00 && unit <= 0xdfff) {
      return "low";
    }
  }
  return undefined;
}

/** Whether a JavaScript string contains only well-formed UTF-16 surrogate pairs. */
export function isWellFormedUnicodeString(value: string): boolean {
  return unicodeSurrogateIssue(value) === undefined;
}

const utf8Encoder = new TextEncoder();

/** Count a string's UTF-8 representation in bytes. */
export function utf8ByteLength(value: string): number {
  return utf8Encoder.encode(value).byteLength;
}
