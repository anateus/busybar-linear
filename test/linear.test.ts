import assert from "node:assert/strict";
import { test } from "node:test";

import {
  configFrom,
  normalizeOpenerUrl,
  pauseActionDetail,
  startActionDetail,
} from "../src/config.ts";
import {
  bucketNeedingMore,
  detectRemoteChanges,
  fetchInitialIssues,
  fetchMoreBucket,
  fetchTeamWorkflowStates,
  findOrCreateIssueLabel,
  hasIssueLabel,
  issueDeepLink,
  mergeIssues,
  pickActiveIssue,
  pickWorkflowState,
  resolveLabelForTeam,
  sortByUrgency,
  updateIssue,
  updateIssueState,
  urgencyRank,
  type BucketCursor,
  type CompletedIssue,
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
            completed: {
              nodes: [
                {
                  id: "i-done",
                  identifier: "ENG-9",
                  title: "Shipped fix",
                  completedAt: "2026-11-27T11:30:00.000Z",
                  updatedAt: "2026-11-27T11:30:00.000Z",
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
  assert.equal(res.recentlyCompleted.length, 1);
  assert.equal(res.recentlyCompleted[0].identifier, "ENG-9");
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

  const halfMin = configFrom({ general: { refresh_minutes: "0.5" } });
  assert.equal(halfMin.refreshMinutes, 0.5);

  const defaults = configFrom(null);
  assert.equal(defaults.apiKey, "");
  assert.equal(defaults.demo, false);
  assert.equal(defaults.includeBacklog, true);
  assert.equal(defaults.refreshMinutes, 1);
  assert.equal(defaults.sound, true);
  assert.equal(defaults.openerUrl, "");
  assert.equal(defaults.openerToken, "");
});

test("detectRemoteChanges identifies remote completions, starts, pauses, and new issues without double-celebrating", () => {
  const prevSync = Date.parse("2026-11-27T12:00:00.000Z");
  const prevIssues = [
    makeIssue({ id: "a", identifier: "ENG-1", stateType: "started" }),
    makeIssue({ id: "b", identifier: "ENG-2", stateType: "unstarted" }),
    makeIssue({ id: "c", identifier: "ENG-3", stateType: "unstarted" }),
  ];
  const nextIssues = [
    // "a" was paused remotely; "b" was started remotely; "c" was completed remotely; "d" is newly assigned
    makeIssue({ id: "a", identifier: "ENG-1", stateType: "unstarted", updatedAt: "2026-11-27T12:01:00.000Z" }),
    makeIssue({ id: "b", identifier: "ENG-2", stateType: "started", updatedAt: "2026-11-27T12:01:30.000Z" }),
    makeIssue({ id: "d", identifier: "ENG-4", stateType: "unstarted", updatedAt: "2026-11-27T12:02:00.000Z" }),
    // Older paginated issue whose updatedAt predates prevSync must NOT trigger a "new" toast
    makeIssue({ id: "old", identifier: "ENG-0", stateType: "unstarted", updatedAt: "2026-11-20T00:00:00.000Z" }),
  ];
  const recentlyCompleted: CompletedIssue[] = [
    {
      id: "c",
      identifier: "ENG-3",
      title: "Closed in desktop app",
      completedAt: "2026-11-27T12:01:45.000Z",
      updatedAt: "2026-11-27T12:01:45.000Z",
    },
    {
      id: "already-celebrated",
      identifier: "ENG-99",
      title: "Done earlier on bar",
      completedAt: "2026-11-27T12:01:50.000Z",
      updatedAt: "2026-11-27T12:01:50.000Z",
    },
    {
      id: "ancient",
      identifier: "ENG-50",
      title: "Done last week",
      completedAt: "2026-11-20T12:00:00.000Z",
      updatedAt: "2026-11-20T12:00:00.000Z",
    },
  ];

  const changes = detectRemoteChanges(
    prevIssues,
    nextIssues,
    recentlyCompleted,
    ["already-celebrated"],
    prevSync,
  );
  assert.deepEqual(
    changes.completed.map((x) => x.identifier),
    ["ENG-3"],
  );
  assert.deepEqual(
    changes.started.map((x) => x.identifier),
    ["ENG-2"],
  );
  assert.deepEqual(
    changes.paused.map((x) => x.identifier),
    ["ENG-1"],
  );
  assert.deepEqual(
    changes.added.map((x) => x.identifier),
    ["ENG-4"],
  );

  // First sync with no prior baseline must never fire historical notifications.
  const cold = detectRemoteChanges([], nextIssues, recentlyCompleted, [], 0);
  assert.deepEqual(cold, { completed: [], started: [], paused: [], added: [] });
});

test("configFrom parses Start/Pause action modes and optional ON IT label with safe defaults", () => {
  const custom = configFrom({
    actions: {
      start_action: "in_progress_cycle",
      pause_action: "to_todo_leave_cycle",
      on_it_label: " on-it ",
    },
  });
  assert.equal(custom.startAction, "in_progress_cycle");
  assert.equal(custom.pauseAction, "to_todo_leave_cycle");
  assert.equal(custom.onItLabel, "on-it");
  assert.equal(startActionDetail("in_progress"), "In Progress");
  assert.equal(startActionDetail("in_progress_cycle"), "Prog + Cycle");
  assert.equal(startActionDetail("cycle_only"), "Add to Cycle");
  assert.equal(startActionDetail("on_it_only"), "ON IT only");
  assert.equal(pauseActionDetail("to_todo"), "Back to Todo");
  assert.equal(pauseActionDetail("to_todo_leave_cycle"), "Todo - Cycle");
  assert.equal(pauseActionDetail("leave_cycle_only"), "Leave Cycle");
  assert.equal(pauseActionDetail("clear_on_it"), "Clear ON IT");

  const invalid = configFrom({
    actions: {
      start_action: "bogus",
      pause_action: "nope",
    },
  });
  assert.equal(invalid.startAction, "in_progress");
  assert.equal(invalid.pauseAction, "to_todo");
  assert.equal(invalid.onItLabel, "");
});

test("pickActiveIssue and detectRemoteChanges support ON IT labels, local pins, and dismissed In Progress issues", () => {
  const todoLabeled = makeIssue({
    id: "a",
    identifier: "ENG-1",
    priority: 3,
    stateType: "unstarted",
    labelName: "Bug",
    labelNames: ["Bug", "On-It"],
  });
  const startedUnlabeled = makeIssue({
    id: "b",
    identifier: "ENG-2",
    priority: 1,
    stateType: "started",
    labelName: "Core",
    labelNames: ["Core"],
  });
  const todoPinned = makeIssue({
    id: "c",
    identifier: "ENG-3",
    priority: 2,
    stateType: "unstarted",
  });

  assert.equal(hasIssueLabel(todoLabeled, "on-it"), true);
  assert.equal(hasIssueLabel(startedUnlabeled, "on-it"), false);

  // Label match beats unlabeled started issue even at lower priority.
  assert.equal(
    pickActiveIssue([todoLabeled, startedUnlabeled], null, { onItLabel: "on-it" })?.id,
    "a",
  );
  // Dismissed started issue is not auto-grabbed.
  assert.equal(
    pickActiveIssue([startedUnlabeled, todoPinned], null, { dismissedIds: ["b"] }),
    null,
  );
  // Pinned local ON IT stays active even when unstarted and autoGrabStarted is false.
  assert.equal(
    pickActiveIssue([startedUnlabeled, todoPinned], null, {
      pinnedId: "c",
      autoGrabStarted: false,
    })?.id,
    "c",
  );
  // autoGrabStarted: false does not grab an unpinned started issue.
  assert.equal(
    pickActiveIssue([startedUnlabeled], null, { autoGrabStarted: false }),
    null,
  );

  // Remote label add/remove triggers started/paused even without status change.
  const prevSync = Date.parse("2026-11-27T12:00:00.000Z");
  const prev = [
    makeIssue({ id: "x", identifier: "ENG-10", stateType: "unstarted", labelNames: [] }),
    makeIssue({ id: "y", identifier: "ENG-11", stateType: "started", labelNames: ["on-it"] }),
  ];
  const next = [
    makeIssue({
      id: "x",
      identifier: "ENG-10",
      stateType: "unstarted",
      labelNames: ["on-it"],
      updatedAt: "2026-11-27T12:01:00.000Z",
    }),
    makeIssue({
      id: "y",
      identifier: "ENG-11",
      stateType: "started",
      labelNames: [],
      updatedAt: "2026-11-27T12:01:00.000Z",
    }),
  ];
  const changes = detectRemoteChanges(prev, next, [], [], prevSync, "on-it");
  assert.deepEqual(
    changes.started.map((i) => i.identifier),
    ["ENG-10"],
  );
  assert.deepEqual(
    changes.paused.map((i) => i.identifier),
    ["ENG-11"],
  );
});

test("updateIssue, fetchInitialIssues (cycles + ON IT label), and findOrCreateIssueLabel handle combined mutations", async () => {
  let lastPayload: Record<string, unknown> = {};
  const initFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    lastPayload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        data: {
          organization: { urlKey: "acme" },
          viewer: {
            started: { nodes: [] },
            onIt: {
              nodes: [
                {
                  id: "i-onit",
                  identifier: "ENG-77",
                  title: "Labeled todo",
                  priority: 4,
                  updatedAt: "2026-11-27T12:00:00.000Z",
                  state: { id: "st-todo", name: "Todo", type: "unstarted" },
                  team: { id: "t-1", key: "ENG" },
                  cycle: { id: "cyc-9", name: null, number: 9 },
                  labels: { nodes: [{ name: "on-it" }, { name: "Infra" }] },
                },
              ],
            },
            completed: { nodes: [] },
            p1: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
            p2: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
            p3: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
            p4: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
            p0: { nodes: [], pageInfo: { hasNextPage: false, endCursor: null } },
          },
          teams: {
            nodes: [
              {
                id: "t-1",
                activeCycle: { id: "cyc-9", name: "", number: 9 },
                states: { nodes: [{ id: "st-todo", name: "Todo", type: "unstarted", position: 0 }] },
              },
            ],
          },
          onItLabels: {
            nodes: [
              { id: "lbl-ws", name: "on-it", team: null },
              { id: "lbl-team", name: "on-it", team: { id: "t-1" } },
            ],
          },
        },
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const initRes = await fetchInitialIssues("key", true, initFetch, "on-it");
  assert.equal(initRes.error, "");
  assert.equal((lastPayload.variables as Record<string, unknown>).onItLabel, "on-it");
  assert.equal(initRes.teamCycles["t-1"]?.id, "cyc-9");
  assert.equal(initRes.teamCycles["t-1"]?.name, "Cycle 9");
  assert.equal(initRes.issues[0].cycleId, "cyc-9");
  assert.equal(initRes.issues[0].cycleName, "Cycle 9");
  assert.deepEqual(initRes.issues[0].labelNames, ["on-it", "Infra"]);
  assert.equal(resolveLabelForTeam(initRes.onItLabels, "t-1")?.id, "lbl-team");
  assert.equal(resolveLabelForTeam(initRes.onItLabels, "t-other")?.id, "lbl-ws");

  // Combined updateIssue sends stateId, explicit cycleId: null, and removedLabelIds together.
  const patchFetch = (async (_url: string | URL | Request, init?: RequestInit) => {
    lastPayload = JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>;
    return new Response(
      JSON.stringify({
        data: {
          issueUpdate: {
            success: true,
            issue: {
              id: "i-onit",
              identifier: "ENG-77",
              title: "Labeled todo",
              priority: 4,
              updatedAt: "2026-11-27T12:05:00.000Z",
              state: { id: "st-todo", name: "Todo", type: "unstarted" },
              team: { id: "t-1", key: "ENG" },
              cycle: null,
              labels: { nodes: [{ name: "Infra" }] },
            },
          },
        },
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const upd = await updateIssue(
    "key",
    "i-onit",
    { stateId: "st-todo", cycleId: null, removedLabelIds: ["lbl-team"] },
    patchFetch,
  );
  assert.equal(upd.error, "");
  assert.deepEqual((lastPayload.variables as Record<string, unknown>).input, {
    stateId: "st-todo",
    cycleId: null,
    removedLabelIds: ["lbl-team"],
  });
  assert.equal(upd.issue?.cycleId, "");
  assert.deepEqual(upd.issue?.labelNames, ["Infra"]);

  // findOrCreateIssueLabel creates a workspace label when absent and createIfMissing is true.
  let callCount = 0;
  const labelFetch = (async () => {
    callCount += 1;
    if (callCount === 1) {
      return new Response(JSON.stringify({ data: { issueLabels: { nodes: [] } } }), { status: 200 });
    }
    return new Response(
      JSON.stringify({
        data: {
          issueLabelCreate: {
            success: true,
            issueLabel: { id: "lbl-new", name: "on-it", team: null },
          },
        },
      }),
      { status: 200 },
    );
  }) as typeof fetch;

  const created = await findOrCreateIssueLabel("key", "on-it", "t-1", [], true, labelFetch);
  assert.equal(created.error, "");
  assert.equal(created.label?.id, "lbl-new");
  assert.equal(callCount, 2);
});
