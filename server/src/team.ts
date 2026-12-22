import {
  Failure,
  integer,
  list,
  record,
  text,
  valid,
  type Api,
} from "./new-api.ts";

const DAY = 86400;
const UTC8 = 8 * 3600;
const midnight = (time: number) => Math.floor((time + UTC8) / DAY) * DAY - UTC8;
type Range = { start: number; end: number };
type Counts = { requests: number; tokens: number };
type ModelTotals = Map<string, Counts>;
type Profile = { id: number; name: string; account: string };
type Participant = {
  profile: Profile;
  totals: ModelTotals;
  usernames: Set<string>;
};
type Snapshot = { members: Participant[]; allIncluded: boolean };

export function rangeFor(
  query: URLSearchParams,
  now: number,
  precision: "hour" | "second" = "hour",
): Range {
  const start = Number(query.get("start"));
  const end = Number(query.get("end"));
  const today = midnight(now);
  if (
    query.size !== 2 ||
    !/^\d{1,10}$/.test(query.get("start") ?? "") ||
    !/^\d{1,10}$/.test(query.get("end") ?? "") ||
    start <= 0 ||
    start !== midnight(start) ||
    start > end ||
    end - start >= 365 * DAY ||
    end >= today + DAY ||
    (midnight(end + 1) !== end + 1 &&
      (end < today || Math.abs(now - end) > 300))
  ) {
    throw new Failure(400);
  }
  if (precision === "second") return { start, end: Math.min(now, end) };
  // Canonical end for a live query: all cutoffs within the current reported hour
  // refer to the very same upstream bucket, including a client-supplied day end.
  return { start, end: end >= today ? Math.floor(now / 3600) * 3600 : end };
}

function merge<K>(dest: Map<K, Counts>, key: K, row: Counts) {
  const old = dest.get(key);
  dest.set(key, {
    requests: integer((old?.requests ?? 0) + row.requests),
    tokens: integer((old?.tokens ?? 0) + row.tokens),
  });
}

function counts(row: Record<string, unknown>): Counts {
  return { requests: integer(row.count), tokens: integer(row.token_used) };
}

// Coalesce concurrent requests. Keep only compact summaries and lookup keys in memory.
// Rejected tasks are evicted immediately and cannot poison subsequent requests.
export function shortCache<T>(size: number) {
  const entries = new Map<string, { until: number; promise: Promise<T> }>();
  return async (key: string, produce: () => Promise<T>) => {
    const existing = entries.get(key);
    if (existing && existing.until > Date.now()) return existing.promise;
    entries.delete(key);
    if (entries.size >= size) entries.delete(entries.keys().next().value!);
    const promise = produce();
    entries.set(key, { until: Date.now() + 30000, promise });
    try {
      return await promise;
    } catch (error) {
      if (entries.get(key)?.promise === promise) entries.delete(key);
      throw error;
    }
  };
}

function profile(row: Record<string, unknown>): Profile {
  const id = integer(row.id, 1);
  const username = text(row.username);
  const chars = [...username.split("@")[0]];
  const account =
    chars.length < 2
      ? "***"
      : `${chars[0]}***${chars.length > 3 ? chars.at(-1) : ""}`;
  const display =
    typeof row.display_name === "string" ? row.display_name.trim() : "";
  const name =
    display &&
    !display.includes("@") &&
    display.toLowerCase() !== username.toLowerCase()
      ? display
      : account;
  return { id, name, account };
}

async function directory(api: Api, excluded: Set<number>, signal: AbortSignal) {
  const members = new Map<number, Profile>();
  const seen = new Set<number>();
  for (let p = 1; p <= 10; p++) {
    const page = record(
      await api.admin("/api/user/", { p, page_size: 100 }, signal),
    );
    const items = list(page.items);
    const total = integer(page.total);
    valid(total <= 1000);
    for (const item of items) {
      const row = record(item);
      const id = integer(row.id, 1);
      valid(!seen.has(id));
      seen.add(id);
      if (row.status === 1 && !row.deleted_at && !excluded.has(id))
        members.set(id, profile(row));
    }
    if (seen.size === total) return members;
    valid(items.length > 0 && seen.size < total);
  }
  throw new Failure();
}

async function flow(
  api: Api,
  people: Map<number, Profile>,
  range: Range,
  signal: AbortSignal,
) {
  const rows = list(
    await api.admin(
      "/api/data/flow",
      {
        start_timestamp: range.start,
        end_timestamp: range.end,
      },
      signal,
    ),
  );
  const result = new Map<number, Participant>();
  let allIncluded = true;
  for (const item of rows) {
    const row = record(item);
    const person = people.get(integer(row.user_id));
    if (!person || row.use_group === "") {
      allIncluded = false;
      continue;
    }
    const values = counts(row);
    if (!values.requests) continue;
    let member = result.get(person.id);
    if (!member) {
      member = { profile: person, totals: new Map(), usernames: new Set() };
      result.set(person.id, member);
    }
    // Account renames do not change member IDs. Use historical login names only
    // for the fixed upstream date query, never in a browser response.
    member.usernames.add(text(row.username));
    merge(member.totals, text(row.model_name), values);
  }
  return { members: [...result.values()], allIncluded };
}

function allowedMembers(team: Participant[], allowed: Set<string>) {
  return team.flatMap(({ profile, totals }) => {
    const models = [...totals]
      .filter(([model]) => allowed.has(model))
      .map(([model, values]) => ({ model, ...values }));
    return models.length ? [{ ...profile, models }] : [];
  });
}

// If the entire active population participates, one station-wide query per slice
// suffices. With exclusions, query by historical username and confirm immutable ID.
// In either case we must reconcile per-model totals before releasing any dates.
function calendarGroups(snapshot: Snapshot, allowed: Set<string>) {
  const members = snapshot.members.filter((member) =>
    [...member.totals.keys()].some((model) => allowed.has(model)),
  );
  if (!snapshot.allIncluded || !members.length) {
    return members.map((member) => ({
      id: member.profile.id,
      usernames: member.usernames,
      totals: member.totals,
    }));
  }
  const totals: ModelTotals = new Map();
  for (const member of members) {
    for (const [model, values] of member.totals)
      if (allowed.has(model)) merge(totals, model, values);
  }
  return [{ id: 0, usernames: new Set([""]), totals }];
}

async function calendar(
  api: Api,
  snapshot: Snapshot,
  range: Range,
  allowed: Set<string>,
  signal: AbortSignal,
) {
  const days = new Map<number, Counts>();
  const dailyModels = new Map<number, ModelTotals>();
  const jobs: { id: number; username: string; from: number; to: number }[] = [];
  const actual = new Map<number, ModelTotals>();
  const groups = calendarGroups(snapshot, allowed);
  for (const { id, usernames } of groups) {
    actual.set(id, new Map());
    for (const username of usernames) {
      for (let from = range.start; from <= range.end; from += 92 * DAY) {
        if (jobs.length >= 160) throw new Failure(503);
        jobs.push({
          id,
          username,
          from,
          to: Math.min(range.end, from + 92 * DAY - 1),
        });
      }
    }
  }
  const cancel = new AbortController();
  const bounded = AbortSignal.any([signal, cancel.signal]);
  async function worker() {
    while (jobs.length && !bounded.aborted) {
      const { id, username, from, to } = jobs.pop()!;
      const rows = list(
        await api.admin(
          "/api/data/",
          {
            start_timestamp: from,
            end_timestamp: to,
            ...(id ? { username } : {}),
          },
          bounded,
        ),
      );
      for (const item of rows) {
        const row = record(item);
        if (id && (row.user_id !== id || row.username !== username)) continue;
        const model = text(row.model_name);
        if (!allowed.has(model)) continue;
        const time = integer(row.created_at);
        valid(time >= from && time <= to && time % 3600 === 0);
        const values = counts(row);
        if (!values.requests && !values.tokens) continue;
        merge(actual.get(id)!, model, values);
        merge(days, midnight(time), values);
        const models =
          dailyModels.get(midnight(time)) ?? new Map<string, Counts>();
        merge(models, model, values);
        dailyModels.set(midnight(time), models);
      }
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(3, jobs.length) }, worker));
    if (signal.aborted) throw new Failure(504);
  } finally {
    cancel.abort();
  }
  let disagrees = false;
  for (const { id, totals } of groups) {
    const hourly = actual.get(id)!;
    for (const [model, expected] of totals) {
      if (!allowed.has(model)) continue;
      const observed = hourly.get(model);
      if (
        observed?.requests !== expected.requests ||
        observed.tokens !== expected.tokens
      )
        disagrees = true;
      hourly.delete(model);
    }
    if (hourly.size) disagrees = true;
  }
  if (disagrees) {
    // Older installations may have ungrouped history in /data but not /data/flow.
    // Split only inconsistent intervals, preserving the ranking's membership filter.
    const people = new Map(
      snapshot.members.map((m) => [m.profile.id, m.profile]),
    );
    const totalsOf = (team: Snapshot) => {
      const result: ModelTotals = new Map();
      for (const m of team.members)
        for (const [name, v] of m.totals)
          if (allowed.has(name)) merge(result, name, v);
      return result;
    };
    const equal = (a: ModelTotals, b: ModelTotals) =>
      a.size === b.size &&
      [...a].every(([name, v]) => {
        const other = b.get(name);
        return other?.requests === v.requests && other.tokens === v.tokens;
      });
    const expected = totalsOf(snapshot);
    const verified: ModelTotals = new Map();
    let remaining = 40;
    days.clear();
    async function reconcile(
      from: number,
      to: number,
      target: ModelTotals,
    ): Promise<void> {
      if (!target.size) return;
      const interval: ModelTotals = new Map();
      for (const [t, models] of dailyModels)
        if (t >= from && t <= to)
          for (const [name, v] of models) merge(interval, name, v);
      if (equal(interval, target)) {
        for (const [t, models] of dailyModels)
          if (t >= from && t <= to)
            for (const [name, v] of models) {
              merge(days, t, v);
              merge(verified, name, v);
            }
        return;
      }
      if (from === midnight(to)) {
        // Only the per-day flow is authoritative here, never the unmatched data.
        for (const [name, v] of target) {
          merge(days, from, v);
          merge(verified, name, v);
        }
        return;
      }
      if (remaining < 2) throw new Failure(503);
      remaining -= 2;
      const mid = from + Math.ceil((midnight(to) - from) / DAY / 2) * DAY;
      const halves = [
        { start: from, end: mid - 1 },
        { start: mid, end: to },
      ];
      const sums = await Promise.all(
        halves.map((part) => flow(api, people, part, signal).then(totalsOf)),
      );
      for (let i = 0; i < 2; i++)
        await reconcile(halves[i].start, halves[i].end, sums[i]);
    }
    await reconcile(range.start, range.end, expected);
    valid(equal(expected, verified));
  }
  return [...days]
    .sort(([a], [b]) => a - b)
    .map(([time, values]) => ({ time, ...values }));
}

export function activeRoster(api: Api, excluded: Set<number>) {
  const roster = shortCache<Map<number, Profile>>(1);
  return () =>
    roster("active", () =>
      directory(api, excluded, AbortSignal.timeout(10000)),
    );
}

export function statistics(api: Api, roster: ReturnType<typeof activeRoster>) {
  const flows = shortCache<Snapshot>(24);
  // A calendar can never outlive its source snapshot. A new flow or roster forces
  // a fresh calendar even if a previous request started just before cache expiry.
  type Days = Awaited<ReturnType<typeof calendar>>;
  const calendars = new WeakMap<
    Snapshot,
    ReturnType<typeof shortCache<Days>>
  >();
  return async (path: string, range: Range, allowed: Set<string>) => {
    if (!allowed.size)
      return path === "/bgd-api/team" ? { members: [] } : { days: [] };
    const key = `${range.start}:${range.end}`;
    const team = await flows(key, async () => {
      const people = await roster();
      return flow(api, people, range, AbortSignal.timeout(8000));
    });
    if (path === "/bgd-api/team")
      return { members: allowedMembers(team.members, allowed) };
    const scope = JSON.stringify([...allowed].sort());
    let cache = calendars.get(team);
    if (!cache) {
      cache = shortCache<Days>(6);
      calendars.set(team, cache);
    }
    const days = await cache(scope, () =>
      calendar(api, team, range, allowed, AbortSignal.timeout(20000)),
    );
    return { days };
  };
}
