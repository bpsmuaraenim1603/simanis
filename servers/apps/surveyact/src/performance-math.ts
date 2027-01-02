import { currentPeriod } from './monthly-document-numbers';

export type Member = { id: string; name: string; primaryRole: string };
export type BlockStats = {
  id: string;
  user: Member;
  supervisor: Member | null;
  progressRole: string;
  totalAssigned: number;
};
export type Collected = {
  done: number;
  approved: number;
  recorded: number;
  last: Date | null;
};
export type Work = {
  id: string;
  name: string;
  startDate: Date;
  endDate: Date;
  targetSample: number;
  UserProgress: BlockStats[];
};

export const period = (date: Date) => ({
  ...currentPeriod(date),
  quarter: Math.ceil(currentPeriod(date).month / 3),
});
export function ratio(
  n: number | undefined | null,
  d: number | undefined | null,
) {
  return n == null || d == null || d <= 0
    ? null
    : Math.round((n * 10000) / d) / 100;
}
function participation(person: Member) {
  return {
    id: person.id,
    name: person.name,
    partner: person.primaryRole === 'User',
    worker: false,
    reviewer: false,
    target: 0,
    done: 0,
    approved: 0,
    supervised: 0,
    checked: 0,
    submitted: 0,
    recorded: 0,
    last: 0,
    invalidTime: false,
  };
}
export function summarizeWork(
  a: Work,
  byBlock: Map<string, Collected>,
  now: Date,
) {
  const people = new Map<string, ReturnType<typeof participation>>();
  const person = (u: Member) => {
    if (!people.has(u.id)) people.set(u.id, participation(u));
    return people.get(u.id)!;
  };
  let done = 0,
    approved = 0;
  for (const b of a.UserProgress) {
    const p = person(b.user);
    if (b.progressRole !== 'PETUGAS') {
      p.reviewer = true;
      continue;
    }
    const count = byBlock.get(b.id) ?? {
      done: 0,
      approved: 0,
      last: null,
      recorded: 0,
    };
    p.worker = true;
    p.target += b.totalAssigned;
    p.done += count.done;
    p.approved += count.approved;
    done += count.done;
    approved += count.approved;
    p.recorded += count.recorded;
    if (count.last) {
      p.last = Math.max(p.last, count.last.getTime());
      if (count.last < a.startDate || count.last > now) p.invalidTime = true;
    }
    if (b.supervisor) {
      const r = person(b.supervisor);
      r.reviewer = true;
      r.supervised += b.totalAssigned;
      r.checked += count.approved;
      r.submitted += count.done;
    }
  }
  const participants = Array.from(people.values(), (p) => {
    const finished =
      p.target > 0 &&
      p.done >= p.target &&
      p.recorded === p.done &&
      !p.invalidTime &&
      p.last > 0;
    return {
      id: p.id,
      name: p.name,
      partner: p.partner,
      worker: p.worker,
      reviewer: p.reviewer,
      target: p.target,
      done: p.done,
      approved: p.approved,
      supervised: p.supervised,
      checked: p.checked,
      submitted: p.submitted,
      duration: finished ? p.last - a.startDate.getTime() : null,
      finished: finished ? new Date(p.last) : null,
    };
  });
  return {
    id: a.id,
    name: a.name,
    start: a.startDate,
    end: a.endDate,
    target: a.targetSample,
    done,
    approved,
    complete: a.endDate <= now && a.targetSample > 0 && done >= a.targetSample,
    participants,
  };
}
