import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import { once } from "node:events";
import { test, type TestContext } from "node:test";
import { loadConfig } from "../src/new-api.ts";
import { createApp } from "../src/server.ts";
import { rangeFor } from "../src/team.ts";

const day = 86400;
const start = Date.parse("2026-01-01T00:00:00+08:00") / 1000;
const end = start + day * 3 - 1;
const now = end + 3900;
const period = `?start=${start}&end=${end}`;
const team = `/bgd-api/team${period}`;
const calendar = `/bgd-api/calendar${period}`;
const health = `/bgd-api/model-health${period}&model=alpha`;
const userHeaders = { authorization: "Bearer member-one", "new-api-user": "1" };
const otherHeaders = {
  authorization: "Bearer member-two",
  "new-api-user": "2",
};
const accounts = [
  {
    id: 1,
    username: "member.one@example.org",
    display_name: "阿一",
    status: 1,
  },
  { id: 2, username: "member-two", display_name: "", status: 1 },
  { id: 3, username: "robot", status: 1 },
  { id: 4, username: "inactive", status: 2 },
  { id: 5, username: "deleted", deleted_at: "2026-01-03", status: 1 },
];

function usage(
  id: number,
  model: string,
  time: number,
  count: number,
  tokens: number,
  group = "standard",
) {
  return {
    user_id: id,
    username: accounts[id - 1].username,
    model_name: model,
    created_at: time,
    count,
    token_used: tokens,
    use_group: group,
    token_id: 44,
    quota: 0,
    channel_name: "internal",
  };
}

async function serve(t: TestContext, server: Server) {
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  t.after(
    () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  );
  const address = server.address();
  assert(address && typeof address === "object");
  return `http://127.0.0.1:${address.port}`;
}

async function fixture(t: TestContext) {
  const logs: Record<string, unknown>[] = [];
  const logQueries: Record<string, string>[] = [];
  const calls: {
    path: string;
    authorization?: string;
    user?: string;
    cookie?: string;
  }[] = [];
  const state = {
    time: now,
    fail: "",
    denied: false,
    disagree: false,
    visible: true,
    redirect: false,
    nullLogs: false,
    movingPages: false,
  };
  const rows = [
    usage(1, "alpha", start, 3, 45),
    usage(1, "alpha", start + 3600, 5, 55, "another"),
    usage(1, "beta", start, 11, 16),
    usage(2, "alpha", start + 2 * day, 9, 27),
    usage(3, "alpha", start, 10, 30),
    usage(4, "alpha", start, 10, 30),
    usage(5, "alpha", start, 10, 30),
    usage(1, "unpublished", start, 17, 51),
    usage(1, "forbidden", start, 10, 90),
  ];
  const origin = await serve(
    t,
    createServer((req, res) => {
      const { pathname: path, searchParams: params } = new URL(
        req.url!,
        "http://example.org",
      );
      const { authorization, cookie } = req.headers;
      calls.push({
        path,
        authorization,
        user: String(req.headers["new-api-user"]),
        cookie,
      });
      const send = (data: unknown) =>
        res.end(JSON.stringify({ success: true, data }));
      if (path === state.fail) {
        return res.end(
          JSON.stringify({
            success: false,
            message: "private backend details",
          }),
        );
      }
      if (path === "/api/user/self") {
        if (
          state.denied ||
          ![userHeaders.authorization, otherHeaders.authorization].includes(
            authorization!,
          )
        ) {
          res.statusCode = 401;
          return res.end("expired");
        }
        return send(
          authorization === userHeaders.authorization
            ? accounts[0]
            : accounts[1],
        );
      }
      if (path === "/api/user/models")
        return send(
          state.visible
            ? [
                authorization === userHeaders.authorization ? "alpha" : "beta",
                "unpublished",
                "BGE_model",
                "alpha%",
              ]
            : [],
        );
      if (path === "/api/pricing")
        return send(
          ["alpha", "beta", "forbidden", "BGE_model", "alpha%"].map(
            (model_name) => ({ model_name }),
          ),
        );
      if (
        authorization !== "Bearer service-only" ||
        req.headers["new-api-user"] !== "98"
      ) {
        res.statusCode = 401;
        return res.end();
      }
      if (path === "/api/user/") {
        const index = (Number(params.get("p")) - 1) * 3;
        return send({
          total: accounts.length,
          items: accounts.slice(index, index + 3),
        });
      }
      if (path === "/api/log/" && req.method === "GET") {
        logQueries.push(Object.fromEntries(params));
        const page = Number(params.get("p"));
        const page_size = Number(params.get("page_size"));
        const offset = page_size * (page - 1);
        return send({
          page,
          page_size,
          total: logs.length + Number(state.movingPages && page > 1),
          items: state.nullLogs ? null : logs.slice(offset, offset + page_size),
        });
      }
      const relevant = rows.filter(
        (row) =>
          row.created_at >= Number(params.get("start_timestamp")) &&
          row.created_at <= Number(params.get("end_timestamp")),
      );
      if (path === "/api/data/flow") {
        if (state.redirect) {
          res.writeHead(302, { Location: "/different-route" });
          return res.end();
        }
        return send(
          relevant
            .filter((row) => row.use_group)
            .map(({ created_at, ...rest }) => rest),
        );
      }
      if (path === "/api/data/") {
        if (!params.has("username"))
          return send(relevant.map(({ username, user_id, ...rest }) => rest));
        const result = relevant.filter(
          (row) => row.username === params.get("username"),
        );
        if (state.disagree) result.push(usage(1, "alpha", start, 2, 15, ""));
        return send(result);
      }
      res.statusCode = 404;
      res.end();
    }),
  );
  const config = loadConfig({
    NEW_API_URL: origin + "/",
    NEW_API_ADMIN_TOKEN: "service-only",
    NEW_API_ADMIN_USER_ID: "98",
    EXCLUDE_USER_IDS: "3, 99",
  });
  const server = await serve(
    t,
    createApp(config, () => state.time),
  );
  const request = async (
    url: string,
    headers: Record<string, string> = userHeaders,
    method = "GET",
  ) => {
    const response = await fetch(server + url, { headers, method });
    assert.match(response.headers.get("cache-control") ?? "", /no-store/);
    const body = (await response.json()) as {
      success: boolean;
      data?: unknown;
      message?: string;
    };
    return { status: response.status, body };
  };
  return { request, state, calls, rows, logs, logQueries };
}

test("fixed routes, constrained configuration and Shanghai date boundaries", async (t) => {
  const env = {
    NEW_API_URL: "http://example.org",
    NEW_API_ADMIN_TOKEN: "synthetic",
    NEW_API_ADMIN_USER_ID: "1",
  };
  assert.throws(() => loadConfig({ ...env, NEW_API_ADMIN_USER_ID: "0" }));
  assert.throws(() =>
    loadConfig({ ...env, NEW_API_URL: "http://hidden@example.org/" }),
  );
  assert.throws(() =>
    loadConfig({ ...env, NEW_API_ADMIN_TOKEN_FILE: "not-opened" }),
  );
  assert.throws(() => loadConfig({ ...env, EXCLUDE_USER_IDS: "1,wrong" }));
  assert.throws(() => loadConfig({ ...env, NEW_API_ADMIN_TOKEN: "" }));
  const { request, calls } = await fixture(t);
  assert.equal((await request("/healthz", {})).status, 200);
  assert.equal((await request("/api/user/", {})).status, 404);
  assert.equal((await request(team, userHeaders, "POST")).status, 405);
  for (const invalid of [
    "",
    `?start=${start}&end=${start - 1}`,
    `?start=${start + 1}&end=${end}`,
    `?start=${start - 364 * day}&end=${end}`,
    `${period}&start=${start}`,
    `${period}&username=other`,
    `?start=${start}&end=${end + 2 * day}`,
    `?start=${start}&end=${end - 3600}`,
  ]) {
    assert.equal((await request(`/bgd-api/team${invalid}`)).status, 400);
  }
  assert.equal(calls.length, 0);
  const first = start - 361 * day;
  const live = rangeFor(new URLSearchParams(`start=${first}&end=${now}`), now);
  const full = rangeFor(
    new URLSearchParams(`start=${first}&end=${end + day}`),
    now,
  );
  assert.deepEqual(live, full);
});

test("never consult administrative APIs without a live authorized account, even on cache hits", async (t) => {
  const { request, state, calls } = await fixture(t);
  assert.equal((await request(team, { "new-api-user": "1" })).status, 401);
  assert.equal(
    (await request(team, { ...userHeaders, "new-api-user": "2" })).status,
    403,
  );
  assert.deepEqual(
    calls.map((c) => c.path),
    ["/api/user/self"],
  );
  assert.equal((await request(team)).status, 200);
  state.denied = true;
  assert.equal((await request(team)).status, 401);
  state.denied = false;
  state.visible = false;
  assert.deepEqual((await request(team)).body.data, { members: [] });
  state.fail = "/api/pricing";
  assert.equal((await request(team)).status, 502);
});

test("team merges by stable ID, masks accounts and shares no privileged fields", async (t) => {
  const { request, calls } = await fixture(t);
  const result = await request(team, {
    ...userHeaders,
    cookie: "private-cookie",
  });
  assert.deepEqual(result, {
    status: 200,
    body: {
      success: true,
      data: {
        members: [
          {
            id: 1,
            name: "阿一",
            account: "m***e",
            models: [{ model: "alpha", requests: 8, tokens: 100 }],
          },
          {
            id: 2,
            name: "m***o",
            account: "m***o",
            models: [{ model: "alpha", requests: 9, tokens: 27 }],
          },
        ],
      },
    },
  });
  assert.equal(calls.filter((c) => c.path === "/api/user/").length, 2);
  for (const call of calls) {
    const admin = ["/api/user/", "/api/data/flow"].includes(call.path);
    assert.equal(
      call.authorization,
      admin ? "Bearer service-only" : userHeaders.authorization,
    );
    assert.equal(call.user, admin ? "98" : "1");
    assert.equal(call.cookie, undefined);
  }
  assert.deepEqual((await request(team, otherHeaders)).body.data, {
    members: [
      {
        id: 1,
        name: "阿一",
        account: "m***e",
        models: [{ model: "beta", requests: 11, tokens: 16 }],
      },
    ],
  });
});

test("calendar cross-checks the same participant and model scope; does not fabricate missing days", async (t) => {
  const { request, calls } = await fixture(t);
  const [first, second] = await Promise.all([
    request(calendar),
    request(calendar),
  ]);
  assert.deepEqual(first.body.data, {
    days: [
      { time: start, requests: 8, tokens: 100 },
      { time: start + 2 * day, requests: 9, tokens: 27 },
    ],
  });
  assert.deepEqual(first, second);
  assert.equal(calls.filter((c) => c.path === "/api/data/").length, 2);
  assert.deepEqual((await request(calendar, otherHeaders)).body.data, {
    days: [{ time: start, requests: 11, tokens: 16 }],
  });
  assert.equal(calls.filter((c) => c.path === "/api/data/flow").length, 1);
  assert.equal(calls.filter((c) => c.path === "/api/user/self").length, 3);
});

test("reconcile legacy history, reject malformed counts and redirects; failures are not cached", async (t) => {
  const { request, calls, state, rows } = await fixture(t);
  state.redirect = true;
  assert.equal((await request(team)).status, 502);
  assert.equal(
    calls.some((c) => c.path === "/different-route"),
    false,
  );
  state.redirect = false;
  state.fail = "/api/data/flow";
  const failure = await request(team);
  assert.equal(failure.status, 502);
  assert.doesNotMatch(JSON.stringify(failure), /private backend details/);
  state.fail = "";
  rows[0].count = -1;
  assert.equal((await request(team)).status, 502);
  rows[0].count = 3;
  state.disagree = true;
  assert.deepEqual((await request(calendar)).body.data, {
    days: [
      { time: start, requests: 8, tokens: 100 },
      { time: start + 2 * day, requests: 9, tokens: 27 },
    ],
  });
  state.disagree = false;
  assert.equal((await request(calendar)).status, 200);
});

test("annual calendar supports account renames, rejects unrelated IDs and bounds upstream work", async (t) => {
  const { request, rows, calls } = await fixture(t);
  const first = start - 362 * day;
  rows.push({ ...usage(1, "alpha", first, 4, 50), username: "old-name" });
  rows.push({ ...usage(3, "alpha", first, 7, 63), username: "old-name" });
  const result = await request(`/bgd-api/calendar?start=${first}&end=${end}`);
  assert.deepEqual(result.body.data, {
    days: [
      { time: first, requests: 4, tokens: 50 },
      { time: start, requests: 8, tokens: 100 },
      { time: start + 2 * day, requests: 9, tokens: 27 },
    ],
  });
  assert.equal(calls.filter((c) => c.path === "/api/data/").length, 12);
});

test("handles a valid empty interval without inventing coverage", async (t) => {
  const { request, rows, calls } = await fixture(t);
  rows.length = 0;
  assert.deepEqual((await request(team)).body.data, { members: [] });
  assert.deepEqual((await request(calendar)).body.data, { days: [] });
  assert.equal(calls.filter((c) => c.path === "/api/data/").length, 0);
});

test("station-wide annual shortcut uses four queries and still reconciles per model", async (t) => {
  const { request, rows, calls } = await fixture(t);
  rows.splice(4, 3);
  const first = start - 362 * day;
  const url = `/bgd-api/calendar?start=${first}&end=${end}`;
  // Legacy empty groups in the station-wide hourly feed must not affect a day.
  rows.push(usage(3, "alpha", start, 2, 6, ""));
  assert.deepEqual(
    (await request(`/bgd-api/calendar?start=${first + day}&end=${end}`)).body
      .data,
    {
      days: [
        { time: start, requests: 8, tokens: 100 },
        { time: start + 2 * day, requests: 9, tokens: 27 },
      ],
    },
  );
  rows.pop();
  calls.length = 0;
  assert.deepEqual((await request(url)).body.data, {
    days: [
      { time: start, requests: 8, tokens: 100 },
      { time: start + 2 * day, requests: 9, tokens: 27 },
    ],
  });
  assert.equal(calls.filter((c) => c.path === "/api/data/").length, 4);
});

const normal = {
  status: "ok",
  response_status: "completed",
  end_reason: "done",
};
const decision = (action: string) => ({
  admin_info: { request_policy: [{ decision: { action }, channel_id: 421 }] },
});

function log(
  id: number,
  meta: unknown = { stream_status: normal },
  overrides = {},
) {
  return {
    id,
    user_id: 1,
    request_id: `private-${id}`,
    type: 2,
    model_name: "alpha",
    created_at: start + id,
    is_stream: true,
    completion_tokens: 100,
    username: "private member",
    token_name: "private token",
    ip: "private ip",
    channel_name: "private channel",
    content: "private raw details",
    other: JSON.stringify(meta),
    ...overrides,
  };
}

test("model health validates the exact model and dates and reauthorizes every cache hit", async (t) => {
  const { request, state, calls, logQueries } = await fixture(t);
  for (const url of [
    health + "&model=beta",
    health + "&type=5",
    health + "&start=1",
    health.replace("alpha", ""),
    health.replace("alpha", "alpha%25"),
    health.replace(String(start), String(start + 1)),
    health.replace(String(end), String(now - 301)),
  ])
    assert.equal((await request(url)).status, 400);
  assert.equal((await request(health, userHeaders, "POST")).status, 405);
  assert.equal((await request(health, {})).status, 401);
  assert.equal(calls.length, 0);
  for (const model of ["beta", "unpublished", "forbidden", "unknown"]) {
    assert.equal((await request(health.replace("alpha", model))).status, 403);
  }
  assert.equal(
    calls.some((c) => c.path === "/api/user/" || c.path === "/api/log/"),
    false,
  );
  state.nullLogs = true;
  const [one, two] = await Promise.all([
    request(health),
    request(health, { ...userHeaders, cookie: "private" }),
  ]);
  assert.deepEqual(one, two);
  assert.deepEqual(one.body.data, {
    samples: [],
    complete: true,
    limited: false,
    summary: { successRate: null, firstMs: null, tps: null },
  });
  assert.deepEqual(logQueries, [
    {
      type: "0",
      model_name: "alpha",
      p: "1",
      page_size: "100",
      start_timestamp: String(start),
      end_timestamp: String(end),
    },
  ]);
  assert.deepEqual(
    calls.find((c) => c.path === "/api/log/"),
    {
      path: "/api/log/",
      authorization: "Bearer service-only",
      user: "98",
      cookie: undefined,
    },
  );
  assert.equal((await request(health, otherHeaders)).status, 403);
  state.visible = false;
  assert.equal((await request(health)).status, 403);
  state.denied = true;
  assert.equal((await request(health)).status, 401);
  assert.equal(logQueries.length, 1);
});

test("health uses inclusive Shanghai seconds, exact underscores, active user IDs and no raw fields", async (t) => {
  const { request, logs, logQueries } = await fixture(t);
  const model_name = "BGE_model";
  const url = health
    .replace("alpha", model_name)
    .replace(String(end), String(end + day));
  logs.push(
    log(10, undefined, { model_name, created_at: now + 1 }),
    log(9, undefined, { model_name, created_at: now, user_id: 2 }),
    ...[3, 4, 5, 31].map((id) =>
      log(id, undefined, { model_name, user_id: id }),
    ),
    log(8, undefined, { model_name: "BGEXmodel" }),
    log(7, undefined, { model_name, type: 6 }),
    log(6, undefined, { model_name, group: "" }),
    log(
      2,
      { frt: 195, stream_status: { status: "ok", end_reason: "eof" } },
      { model_name, created_at: start, use_time: 2 },
    ),
    log(1, undefined, { model_name, created_at: start - 1 }),
  );
  const result = await request(url);
  assert.deepEqual(result.body.data, {
    samples: [
      { time: start, state: "success", firstMs: 195, durationSec: 2 },
      { time: now, state: "success" },
    ],
    complete: true,
    limited: false,
    summary: { successRate: 100, firstMs: 195, tps: null },
  });
  assert.equal(logQueries[0].model_name, model_name);
  assert.equal(logQueries[0].end_timestamp, String(now));
  await request(url.replace(String(end + day), String(now - 5)));
  assert.equal(logQueries[1].end_timestamp, String(now - 5));
});

test("request outcomes use terminal evidence, exclude business refusals and interruptions, and never estimate speed", async (t) => {
  const { request, logs } = await fixture(t);
  logs.push(
    log(12, { ...decision("success"), frt: 1100 }, { is_stream: false }),
    log(11, { status_code: 502, ...decision("retry") }, { type: 5 }),
    log(10, { status_code: 503, ...decision("stop") }, { type: 5 }),
    log(
      9,
      { status_code: 400, error_code: "invalid_request", ...decision("stop") },
      { type: 5 },
    ),
    log(8, {
      stream_status: {
        status: "error",
        end_reason: "client_gone",
        end_error: "private",
      },
    }),
    log(7, { stream_status: { ...normal, response_status: "incomplete" } }),
    log(6, {
      stream_status: { ...normal, response_status: "failed" },
      frt: 500,
    }),
    log(5, {}, { other: "invalid private data" }),
    log(4, { status_code: 502 }, { type: 5 }),
    log(
      3,
      { stream_status: normal, frt: 200, generation_ms: 4000 },
      { use_time: 5 },
    ),
    log(2, { stream_status: normal, frt: 300, tps: 15 }, { use_time: 9 }),
    log(
      1,
      { status_code: 503, ...decision("retry") },
      { type: 5, request_id: "private-2" },
    ),
    log(
      13,
      { status_code: 503, ...decision("retry") },
      { type: 5, request_id: "private-8", created_at: start },
    ),
    log(
      14,
      { status_code: 499, ...decision("stop") },
      { type: 5, created_at: start },
    ),
    log(
      15,
      { stream_status: { end_reason: "ping_fail" } },
      { created_at: start },
    ),
    log(
      16,
      { stream_status: { response_status: "cancelled" } },
      { created_at: start },
    ),
  );
  const result = await request(health);
  assert.deepEqual(result.body.data, {
    samples: [
      {
        time: start + 2,
        state: "success",
        firstMs: 300,
        durationSec: 9,
        tps: 15,
      },
      {
        time: start + 3,
        state: "success",
        firstMs: 200,
        durationSec: 5,
        tps: 25,
      },
      { time: start + 4, state: "unknown", reason: "结果未确认" },
      { time: start + 5, state: "unknown", reason: "结果未确认" },
      {
        time: start + 6,
        state: "interrupted",
        reason: "生成异常中断",
        firstMs: 500,
      },
      { time: start + 7, state: "unknown", reason: "结果未确认" },
      { time: start + 10, state: "failure", reason: "请求失败" },
      { time: start + 11, state: "unknown", reason: "结果未确认" },
      { time: start + 12, state: "success" },
    ],
    complete: true,
    limited: false,
    summary: { successRate: 60, firstMs: 250, tps: 20 },
  });
  assert.doesNotMatch(
    JSON.stringify(result),
    /private|admin_info|token|user_id|request_id|channel|status_code/,
  );
});

test("the summary covers all settled requests, not just the last 50, even with cross-page retries", async (t) => {
  const { request, logs, logQueries } = await fixture(t);
  for (let id = 101; id > 1; id--) logs.push(log(id));
  logs.push(log(1, { status_code: 503 }, { type: 5, request_id: "private-2" }));
  logs.push(
    log(
      102,
      { stream_status: { end_reason: "timeout" } },
      { created_at: start, completion_tokens: 0 },
    ),
  );
  const result = await request(health);
  assert.deepEqual(
    logQueries.map((q) => q.p),
    ["1", "2"],
  );
  assert.deepEqual(result.body.data, {
    samples: Array.from({ length: 50 }, (_, i) => ({
      time: start + i + 52,
      state: "success",
    })),
    complete: true,
    limited: false,
    summary: { successRate: 10000 / 101, firstMs: null, tps: null },
  });
});

test("annual health scans are bounded; distinguish 50 available from a short limited sample", async (t) => {
  const { request, logs, logQueries } = await fixture(t);
  const annual = health.replace(String(start), String(start - 362 * day));
  for (let id = 350; id >= 1; id--) logs.push(log(id));
  const recent = await request(annual);
  assert.equal(logQueries.length, 1);
  assert.deepEqual(recent.body.data, {
    samples: Array.from({ length: 50 }, (_, i) => ({
      time: start + i + 301,
      state: "success",
    })),
    complete: false,
    limited: false,
    summary: null,
  });
  for (const row of logs.slice(1)) row.user_id = 3;
  const partial = await request(health);
  assert.deepEqual(
    logQueries.slice(1).map((q) => q.p),
    ["1", "2", "3"],
  );
  assert.deepEqual(partial.body.data, {
    samples: [{ time: start + 350, state: "success" }],
    complete: false,
    limited: true,
    summary: null,
  });
});

test("health fails closed on upstream errors, changing pages and malformed data; failures are not cached", async (t) => {
  const { request, logs, state } = await fixture(t);
  state.fail = "/api/log/";
  const result = await request(health);
  assert.equal(result.status, 502);
  assert.doesNotMatch(JSON.stringify(result), /private/);
  state.fail = "";
  for (let id = 101; id; id--) logs.push(log(id));
  state.nullLogs = true;
  assert.equal((await request(health)).status, 502);
  state.nullLogs = false;
  state.movingPages = true;
  const changed = await request(health);
  assert.equal(changed.status, 200);
  assert.equal((changed.body.data as { summary: unknown }).summary, null);
});

test("live cache coalesces within 30 seconds without rounding or exceeding the requested cutoff", async (t) => {
  const { request, logs, logQueries, state } = await fixture(t);
  const live = health.replace(String(end), String(end + day));
  state.time = now - 6;
  logs.push(log(1, undefined, { created_at: state.time }));
  const first = await request(live);
  state.time += 3;
  assert.deepEqual(await request(live), first);
  assert.equal(logQueries.length, 1);
  const earlier = await request(
    live.replace(String(end + day), String(now - 10)),
  );
  assert.deepEqual((earlier.body.data as { samples: unknown[] }).samples, []);
  state.time += 30;
  assert.equal((await request(live)).status, 200);
  assert.deepEqual(
    logQueries.map((q) => Number(q.end_timestamp)),
    [now - 6, now - 10, state.time],
  );
});

test("rate limit counts only uncached health windows", async (t) => {
  const { request, logQueries } = await fixture(t);
  for (let i = 0; i < 24; i++) {
    assert.equal(
      (await request(health.replace(String(start), String(start - i * day))))
        .status,
      200,
    );
  }
  assert.equal(
    (await request(health.replace(String(start), String(start - 24 * day))))
      .status,
    503,
  );
  assert.equal((await request(health)).status, 200);
  assert.equal(logQueries.length, 24);
});
