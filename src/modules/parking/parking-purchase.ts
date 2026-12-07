import type { ChargeableInterval } from './parking-schedule.js';

const MILLISECONDS_PER_MINUTE = 60_000;

export function* parkingWindows(
  intervals: ChargeableInterval[],
  intervalMinutes: number,
  durationMinutes = intervalMinutes,
) {
  let previousChargeableMs = 0;
  for (const { startsAt, endsAt } of intervals) {
    const intervalStart = startsAt.getTime();
    const chargeableMs = previousChargeableMs + endsAt.getTime() - intervalStart;
    while (durationMinutes * MILLISECONDS_PER_MINUTE <= chargeableMs) {
      yield {
        durationMinutes,
        expiresAt: new Date(intervalStart + durationMinutes * MILLISECONDS_PER_MINUTE - previousChargeableMs),
        truncatedAtClose: false,
      };
      durationMinutes += intervalMinutes;
    }
    previousChargeableMs = chargeableMs;
  }

  const closing = intervals.at(-1);
  // El último bloque se cobra si queda tiempo tras el bloque anterior.
  if (closing && (durationMinutes - intervalMinutes) * MILLISECONDS_PER_MINUTE < previousChargeableMs) {
    yield { durationMinutes, expiresAt: closing.endsAt, truncatedAtClose: true };
  }
}

export function calculateParkingAmount(blockAmount: string, blocks: number) {
  const blockCents = Math.round(Number(blockAmount) * 100);
  return ((blockCents * blocks) / 100).toFixed(2);
}
