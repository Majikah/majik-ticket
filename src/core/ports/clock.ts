/** Injectable time source so expiry and redemption behavior is deterministic in tests. */
export interface ClockProvider {
  now(): Date;
}

/** Default clock backed by the host runtime. */
export class SystemClockProvider implements ClockProvider {
  now(): Date {
    return new Date();
  }
}
