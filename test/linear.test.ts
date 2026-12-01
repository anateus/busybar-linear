import assert from "node:assert/strict";
import { test } from "node:test";

import { configFrom, normalizeOpenerUrl } from "../src/config.ts";
import {
  bucketNeedingMore,
  fetchInitialIssues,
  fetchMoreBucket,
  fetchTeamWorkflowStates,
  issueDeepLink,
  mergeIssues,
  pickActiveIssue,
  pickWorkflowState,
  sortByUrgency,
  updateIssueState,
  urgencyRank,
  type BucketCursor,
  type Issue,
  type WorkflowStateNode,
} from "../src/linear.ts";

function makeIssue(overrides: Partial<Issue> = {}): Issue {
  return {
    id: "id-1",
    identifier: "ENG-1",
    title: "Sample issue",
    priority: 3,
    stateId: "st-todo",
    stateName: "Todo",
    stateType: "unstarted",
    teamId: "team-1",
    teamKey: "ENG",
    projectName: "",
    labelName: "",
    updatedAt: "2026-11-27T12:00:00.000Z",
    ...overrides,
  };
}

test("urgencyRank and sortByUrgency order Urgent (1) -> High (2) -> Medium (3) -> Low (4) -> None (0)", () => {
  assert.deepEqual(
    [1, 2, 3, 4, 0].map((p) => urgencyRank(p)),
    [0, 1, 2, 3, 4],
  );

  const unsorted = [
    makeIssue({ id: "none", identifier: "ENG-5", priority: 0 }),
    makeIssue({ id: "low", identifier: "ENG-4", priority: 4 }),
    makeIssue({ id: "urg-todo", identifier: "ENG-2", priority: 1, stateType: "unstarted", updatedAt: "2026-11-27T15:00:00.000Z" }),
    makeIssue({ id: "urg-started", identifier: "ENG-1", priority: 1, stateType: "started", updatedAt: "2026-11-27T10:00:00.000Z" }),
    makeIssue({ id: "med", identifier: "ENG-3", priority: 3 }),
    makeIssue({ id: "high", identifier: "ENG-6", priority: 2 }),
  ];

  const sorted = sortByUrgency(unsorted);
  assert.deepEqual(
    sorted.map((x) => x.id),
    ["urg-started", "urg-todo", "high", "med", "low", "none"],
  );
});

test("pickActiveIssue grabs already-started issue by urgency and respects preferredId", () => {
  const todo = makeIssue({ id: "a", priority: 1, stateType: "unstarted" });
  const startedHigh = makeIssue({ id: "b", priority: 2, stateType: "started" });
  const startedLow = makeIssue({ id: "c", priority: 4, stateType: "started" });

  assert.equal(pickActiveIssue([todo], null), null);
  assert.equal(pickActiveIssue([todo, startedLow, startedHigh], null)?.id, "b");
  assert.equal(pickActiveIssue([todo, startedLow, startedHigh], "c")?.id, "c");
  assert.equal(pickActiveIssue([todo, startedLow], "gone")?.id, "c");
});

test("bucketNeedingMore lazily requests next page only when scrolling near an unloaded bucket", () => {
  const issues = sortByUrgency([
    makeIssue({ id: "u1", identifier: "ENG-1", priority: 1 }),
    makeIssue({ id: "u2", identifier: "ENG-2", priority: 1 }),
    makeIssue({ id: "h1", identifier: "ENG-3", priority: 2 }),
    makeIssue({ id: "m1", identifier: "ENG-4", priority: 3 }),
  ]);
  const buckets: BucketCursor[] = [
    { priority: 1, hasNextPage: false, endCursor: null },
    { priority: 2, hasNextPage: true, endCursor: "cur-2" },
    { priority: 3, hasNextPage: true, endCursor: "cur-3" },
    { priority: 4, hasNextPage: false, endCursor: null },
    { priority: 0, hasNextPage: false, endCursor: null },
  ];

  // At index 0 (Urgent), not yet near the end of High bucket (index 2).
  assert.equal(bucketNeedingMore(issues, buckets, 0, 1), null);
  // At index 1 (last Urgent), within threshold=1 of High's tail (index 2) -> loads High.
  assert.equal(bucketNeedingMore(issues, buckets, 1, 1)?.priority, 2);
  // Once High is exhausted, scrolling to Medium loads Medium.
  const bucketsNoHigh = buckets.map((b) => (b.priority === 2 ? { ...b, hasNextPage: false } : b));
  assert.equal(bucketNeedingMore(issues, bucketsNoHigh, 2, 1)?.priority, 3);
});

test("pickWorkflowState prefers Todo / In Progress / Done by name then falls back to lowest position", () => {
  const states: WorkflowStateNode[] = [
    { id: "u1", name: "Ready", type: "unstarted", position: 1 },
    { id: "u2", name: "Todo", type: "unstarted", position: 2 },
    { id: "s1", name: "In Review", type: "started", position: 1 },
    { id: "s2", name: "In Progress", type: "started", position: 2 },
    { id: "c1", name: "Shipped", type: "completed", position: 1 },
    { id: "c2", name: "Done", type: "completed", position: 2 },
  ];
  assert.equal(pickWorkflowState(states, "unstarted")?.id, "u2");
  assert.equal(pickWorkflowState(states, "started")?.id, "s2");
  assert.equal(pickWorkflowState(states, "completed")?.id, "c2");

  const custom: WorkflowStateNode[] = [
    { id: "x2", name: "Coding", type: "started", position: 5 },
    { id: "x1", name: "Active", type: "started", position: 1 },
  ];
  assert.equal(pickWorkflowState(custom, "started")?.id, "x1");
});

test("GraphQL client sends Linear personal API key without Bearer and parses buckets and mutations", async () => {
  let seenAuth = "";
  let seenBody = "";

  const mockFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    const headers = init?.headers as Record<string, string>;
    seenAuth = headers.Authorization;
    seenBody = String(init?.body ?? "");
    return new Response(
      JSON.stringify({
        data: {
          organization: { urlKey: "acme-co" },
          viewer: {
            started: {
              nodes: [
                {
                  id: "i-start",
                  identifier: "ENG-10",
                  title: "Active task",
                  priority: 2,
                  updatedAt: "2026-11-27T10:00:00.000Z",
                  state: { id: "st-1", name: "In Progress", type: "started" },
                  team: { id: "t-1", key: "ENG" },
                  project: { name: "Core" },
                  labels: { nodes: [{ name: "Backend" }] },
                },
              ],
            },
            p1: {
              nodes: [
                {
                  id: "i-urg",
                  identifier: "ENG-11",
                  title: "Urgent task",
                  priority: 1,
                  updatedAt: "2026-11-27T11:00:00.000Z",
                  state: { id: "st-0", name: "Todo", type: "unstarted" },
                  team: { id: "t-1", key: "ENG" },
                  project: null,
                  labels: { nodes: [] },
                },
              ],
              pageInfo: { hasNextPage: true, endCursor: "cursor-p1" },
            },
            p2: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
            p3: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
            p4: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
            p0: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
          },
          teams: {
            nodes: [
              {
                id: "t-1",
                states: {
                  nodes: [
                    { id: "st-0", name: "Todo", type: "unstarted", position: 0 },
                    { id: "st-1", name: "In Progress", type: "started", position: 1 },
                    { id: "st-2", name: "Done", type: "completed", position: 2 },
                  ],
                },
              },
            ],
          },
        },
      }),
      { status: 200, headers: { "Content-Type": "application/json" } },
    );
  }) as typeof fetch;

  const res = await fetchInitialIssues("test_linear_key_123", true, mockFetch);
  assert.equal(seenAuth, "test_linear_key_123");
  assert.ok(seenBody.includes("BusyBarInitial"));
  assert.equal(res.error, "");
  assert.equal(res.authError, false);
  assert.equal(res.workspace, "acme-co");
  assert.equal(res.teamStates["t-1"]?.length, 3);
  assert.equal(pickWorkflowState(res.teamStates["t-1"], "unstarted")?.id, "st-0");
  assert.equal(pickWorkflowState(res.teamStates["t-1"], "started")?.id, "st-1");
  assert.equal(pickWorkflowState(res.teamStates["t-1"], "completed")?.id, "st-2");
  assert.deepEqual(
    res.issues.map((x) => x.identifier),
    ["ENG-11", "ENG-10"],
  );
  assert.equal(res.issues[1].projectName, "Core");
  assert.equal(res.issues[1].labelName, "Backend");
  assert.equal(res.buckets[0].hasNextPage, true);
  assert.equal(res.buckets[0].endCursor, "cursor-p1");

  // Lazy load more from p1
  const moreFetch = (async () =>
    new Response(
      JSON.stringify({
        data: {
          organization: { urlKey: "acme-co" },
          viewer: {
            assignedIssues: {
              nodes: [
                {
                  id: "i-urg-2",
                  identifier: "ENG-12",
                  title: "Second urgent",
                  priority: 1,
                  updatedAt: "2026-11-27T09:00:00.000Z",
                  state: { id: "st-0", name: "Todo", type: "unstarted" },
                  team: { id: "t-1", key: "ENG" },
                },
              ],
              pageInfo: { hasNextPage: false, endCursor: null },
            },
          },
        },
      }),
      { status: 200 },
    )) as typeof fetch;

  const more = await fetchMoreBucket("test_linear_key_123", res.buckets[0], true, moreFetch);
  assert.equal(more.error, "");
  assert.equal(more.added.length, 1);
  assert.equal(more.bucket.hasNextPage, false);
  const merged = mergeIssues(res.issues, more.added);
  assert.deepEqual(
    merged.map((x) => x.identifier),
    ["ENG-11", "ENG-12", "ENG-10"],
  );

  // Team states + issueUpdate
  const statesFetch = (async () =>
    new Response(
      JSON.stringify({
        data: {
          team: {
            states: {
              nodes: [
                { id: "st-prog", name: "In Progress", type: "started", position: 1 },
                { id: "st-done", name: "Done", type: "completed", position: 2 },
              ],
            },
          },
        },
      }),
      { status: 200 },
    )) as typeof fetch;
  const states = await fetchTeamWorkflowStates("test_linear_key_123", "t-1", statesFetch);
  assert.equal(states.error, "");
  assert.equal(states.states.length, 2);

  const mutFetch = (async () =>
    new Response(
      JSON.stringify({
        data: {
          issueUpdate: {
            success: true,
            issue: {
              id: "i-urg",
              identifier: "ENG-11",
              title: "Urgent task",
              priority: 1,
              updatedAt: "2026-11-27T12:00:00.000Z",
              state: { id: "st-prog", name: "In Progress", type: "started" },
              team: { id: "t-1", key: "ENG" },
            },
          },
        },
      }),
      { status: 200 },
    )) as typeof fetch;
  const updated = await updateIssueState("test_linear_key_123", "i-urg", "st-prog", mutFetch);
  assert.equal(updated.error, "");
  assert.equal(updated.issue?.stateType, "started");

  // 401 auth error detection
  const authFailFetch = (async () =>
    new Response(JSON.stringify({ errors: [{ message: "Authentication required" }] }), {
      status: 401,
    })) as typeof fetch;
  const failed = await fetchInitialIssues("bad-key", true, authFailFetch);
  assert.equal(failed.authError, true);
});

test("issueDeepLink formats linear:// URLs and rejects invalid segments", () => {
  assert.equal(issueDeepLink("acme-co", "ENG-412"), "linear://acme-co/issue/ENG-412");
  assert.equal(issueDeepLink("  my.org ", " OPS-7 "), "linear://my.org/issue/OPS-7");
  assert.equal(issueDeepLink("", "ENG-412"), null);
  assert.equal(issueDeepLink("acme", ""), null);
  assert.equal(issueDeepLink("../evil", "ENG-1"), null);
  assert.equal(issueDeepLink("acme", "ENG-1/extra"), null);
  assert.equal(issueDeepLink("acme", "ENG-1;id"), null);
});

test("configFrom and normalizeOpenerUrl parse Linear and computer opener settings", () => {
  const demo = configFrom({
    linear: { api_key: " demo ", include_backlog: false },
    general: { refresh_minutes: "10", sound: false },
    computer: { opener_url: " 10.0.4.19:47821 ", opener_token: " sec-123 " },
  });
  assert.equal(demo.demo, true);
  assert.equal(demo.includeBacklog, false);
  assert.equal(demo.refreshMinutes, 10);
  assert.equal(demo.sound, false);
  assert.equal(demo.openerUrl, "http://10.0.4.19:47821/open");
  assert.equal(demo.openerToken, "sec-123");

  assert.equal(normalizeOpenerUrl(""), "");
  assert.equal(normalizeOpenerUrl("http://10.0.4.19:47821"), "http://10.0.4.19:47821/open");
  assert.equal(normalizeOpenerUrl("http://10.0.4.19:47821/"), "http://10.0.4.19:47821/open");
  assert.equal(normalizeOpenerUrl("http://10.0.4.19:47821/custom"), "http://10.0.4.19:47821/custom");
  assert.equal(normalizeOpenerUrl("https://mac.local:8443/open"), "https://mac.local:8443/open");
  assert.equal(normalizeOpenerUrl("file:///etc/passwd"), "");

  const defaults = configFrom(null);
  assert.equal(defaults.apiKey, "");
  assert.equal(defaults.demo, false);
  assert.equal(defaults.includeBacklog, true);
  assert.equal(defaults.refreshMinutes, 5);
  assert.equal(defaults.sound, true);
  assert.equal(defaults.openerUrl, "");
  assert.equal(defaults.openerToken, "");
});
