export const kinds = ['SPK', 'BAST'] as const;
export type Kind = (typeof kinds)[number];
export type Ledger = Record<Kind, Record<string, number>> & { closed?: number };
export type Member = { userId: string; name: string; month: number };
export const emptyLedger = (): Ledger => ({ SPK: {}, BAST: {} });
export const memberKey = (month: number, userId: string) =>
  month + ':' + userId;
export const codeFor = (n?: number) =>
  n == null ? '' : 'B-' + String(n).padStart(3, '0');

// Use WIB for the boundary, independent of the host or browser time zone.
export function currentPeriod(now = new Date()) {
  const wib = new Date(now.getTime() + 7 * 3600000);
  return { year: wib.getUTCFullYear(), month: wib.getUTCMonth() + 1 };
}

export function closedThrough(year: number, now = new Date()) {
  const current = currentPeriod(now);
  return year < current.year ? 12 : year > current.year ? 0 : current.month - 1;
}

// Locked entries are never recycled, even if an assignment is removed.
// Open periods are previews: their numbers are not written to the ledger.
export function allocate(
  locked: Record<string, number>,
  members: Member[],
  through: number,
  previouslyClosed = 0,
) {
  const cursor = new Map<number, number>();
  const seen = new Set<string>();

  for (const [key, n] of Object.entries(locked)) {
    const month = Number(key.split(':')[0]);
    const slot = month + ':' + n;
    if (
      !Number.isSafeInteger(n) ||
      n < 1 ||
      !Number.isInteger(month) ||
      month < 1 ||
      month > 12 ||
      seen.has(slot)
    ) {
      throw new Error(
        'Nomor dokumen tidak valid atau ganda. Periksa register bulanan.',
      );
    }
    seen.add(slot);
    if (month <= previouslyClosed)
      cursor.set(month, Math.max(n, cursor.get(month) ?? 0));
  }
  const result = { ...locked };

  const sorted = [...members].sort(
    (a, b) =>
      a.month - b.month ||
      a.name.localeCompare(b.name, 'id', { sensitivity: 'base' }) ||
      a.userId.localeCompare(b.userId),
  );
  for (const { month, userId } of sorted) {
    const key = memberKey(month, userId);
    if (result[key] !== undefined) continue;
    let next = (cursor.get(month) ?? 0) + 1;
    while (seen.has(month + ':' + next)) next++;
    cursor.set(month, next);
    result[key] = next;
    if (month <= through) locked[key] = next;
  }
  return result;
}
