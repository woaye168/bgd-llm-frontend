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
  const calls: {
    path: string;
    authorization?: string;
    user?: string;
    cookie?: string;
  }[] = [];
  const state = {
    fail: "",
    denied: false,
    disagree: false,
    visible: true,
    redirect: false,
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
              ]
            : [],
        );
      if (path === "/api/pricing")
        return send(
          ["alpha", "beta", "forbidden"].map((model_name) => ({ model_name })),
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
    createApp(config, () => now),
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
  return { request, state, calls, rows };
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
