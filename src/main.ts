/**
 * Linear for the BUSY Bar: browse your assigned issues from most urgent to
 * least urgent, acquire one as In Progress (shown as your BUSY status on the
 * bar), and mark it Done with the big Start/Pause button.
 *
 * Controls:
 *   Scroll Wheel : step through assigned issues one by one (most -> least urgent)
 *   Start        : open action menu (DONE / PAUSE / BACK for active, START / BACK for open)
 *   OK           : open displayed issue on linked computer via linear:// (confirms inside menus)
 *   Hold OK      : refresh issues from Linear immediately
 *   Back         : return to Active BUSY view while browsing, or exit the app
 */

import { device, DeviceHttpError } from "@shared/device";
import { loadValues } from "@shared/settings";

import manifest from "./appmeta/manifest.json";
import { configFrom, type Config } from "./config.ts";
import { demoIssues } from "./demo.ts";
import { USB_ADDRESS, type WebAddress } from "./help.ts";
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
  type BucketCursor,
  type Issue,
  type WorkflowStateNode,
} from "./linear.ts";
import { sendOpenUrl } from "./opener.ts";
import {
  backFrame,
  frontFrame,
  type ConfirmOption,
  type Element,
  type PendingConfirm,
  type ToastBanner,
} from "./screens.ts";
import { loadStore, saveStore, type StoredState } from "./store.ts";

const APP = manifest.id;
/**
 * Draw below the default priority (50) used by macOS BUSY App's "ON CALL" status
 * (and still above built-in baseline 10) so ON CALL automatically takes over the
 * display when a call starts, and Linear restores cleanly once the call ends.
 */
const DRAW_PRIORITY = 20;
const MIN = 60000;
const TICK_MS = 2000;
const QUIET_AFTER_INPUT = 6000;
const BROWSE_TIMEOUT = 45000;
const CONFIRM_TIMEOUT = 20000;
const HELP_REFRESH = 30000;
/** Coalesce rapid scroll-wheel clicks into one jump, capping max wait while spinning continuously. */
const WHEEL_DEBOUNCE_MS = 55;
const WHEEL_MAX_WAIT_MS = 140;
/** Wait until the wheel settles before triggering lazy network pagination. */
const LOAD_MORE_DELAY_MS = 300;
const RETRY_MIN = [1, 3, 10];

let config: Config = configFrom(null);
let stored: StoredState = {
  keyHash: "",
  updated: 0,
  workspace: "",
  activeId: null,
  issues: [],
  teamStates: {},
};
let workspace = "";
let issues: Issue[] = [];
let buckets: BucketCursor[] = [];
let teamStates: Record<string, WorkflowStateNode[]> = {};
let activeId: string | null = null;
let selectedIndex = 0;
let browsing = false;
let loaded = false;
let authError = false;
let lastError = "";
let syncing = false;
let loadingMore = false;
let busyAction = "";
let mutating = false;
let opening = false;
let nextSyncAt = 0;
let failures = 0;
let lastInput = 0;
let pendingConfirm: PendingConfirm | null = null;
let confirmUntil = 0;
let toast: ToastBanner | null = null;
let toastUntil = 0;
let addresses: WebAddress[] = [];
let helpCheckedAt = 0;
let helpChecking = false;
let stopped = false;

let drawnElements: Record<string, string> = {};
/** True while a higher-priority status (e.g. ON CALL at priority 50) owns the display. */
let preempted = false;
let drawing = false;
let drawAgain = false;
let wheelTimer: ReturnType<typeof setTimeout> | null = null;
let wheelBatchStart = 0;
let loadMoreTimer: ReturnType<typeof setTimeout> | null = null;

const report = (e: unknown) =>
  console.error(`${APP}: ${e instanceof Error ? e.message : String(e)}`);

function isPriorityConflict(e: unknown): boolean {
  return e instanceof DeviceHttpError && e.status === 409;
}

function activeIssue(): Issue | null {
  if (activeId === null) return null;
  for (let i = 0; i < issues.length; i += 1) {
    if (issues[i].id === activeId && issues[i].stateType === "started") return issues[i];
  }
  return null;
}

function hasMoreIssues(): boolean {
  for (let i = 0; i < buckets.length; i += 1) {
    if (buckets[i].hasNextPage) return true;
  }
  return false;
}

function clampSelection(): void {
  if (issues.length === 0) {
    selectedIndex = 0;
  } else if (selectedIndex >= issues.length) {
    selectedIndex = issues.length - 1;
  } else if (selectedIndex < 0) {
    selectedIndex = 0;
  }
}

function showToast(banner: ToastBanner, ms = 2200): void {
  toast = banner;
  toastUntil = Date.now() + ms;
  void render();
}

function persist(updated: number): void {
  stored = {
    keyHash: stored.keyHash,
    updated,
    workspace,
    activeId,
    issues,
    teamStates,
  };
  saveStore(stored);
}

// ---------------------------------------------------------------------------
// Diff-based drawing (front & back), never sending redundant updates.

async function sendFrame(
  elements: Element[],
  drawn: Record<string, string>,
  led: string | null,
): Promise<Record<string, string>> {
  const next: Record<string, string> = {};
  const changed: Element[] = [];
  for (let i = 0; i < elements.length; i += 1) {
    const e = elements[i];
    const json = JSON.stringify(e);
    next[e.id] = json;
    if (led !== null || drawn[e.id] !== json) changed.push(e);
  }
  const gone: string[] = [];
  for (const id in drawn) if (!(id in next)) gone.push(id);
  for (let i = 0; i < changed.length; i += 1) {
    const prev = drawn[changed[i].id];
    if (prev !== undefined && JSON.parse(prev).type !== changed[i].type) {
      gone.push(changed[i].id);
    }
  }
  if (gone.length > 0) await device.DisplayClear({ application_name: APP, element_ids: gone });
  if (changed.length > 0) {
    const params: {
      application_name: string;
      priority: number;
      elements: Element[];
      led_notification_color?: string;
    } = {
      application_name: APP,
      priority: DRAW_PRIORITY,
      elements: changed,
    };
    if (led !== null) params.led_notification_color = led;
    await device.DisplayDraw(params);
  }
  return next;
}

async function forgetScreens(): Promise<void> {
  drawnElements = {};
  await device.DisplayClear({ application_name: APP });
}

/**
 * Lightweight probe to detect when a higher-priority status (such as ON CALL)
 * has evicted our canvas, without disturbing scrolling text animations.
 */
async function checkDisplayOwnership(): Promise<void> {
  if (drawing || stopped || wheelTimer !== null) return;
  if (preempted) {
    void render();
    return;
  }
  const probeRaw = drawnElements.b_div ?? drawnElements.f_bg;
  if (probeRaw === undefined) return;
  try {
    await device.DisplayDraw({
      application_name: APP,
      priority: DRAW_PRIORITY,
      elements: [JSON.parse(probeRaw) as Element],
    });
  } catch (e) {
    if (isPriorityConflict(e)) {
      if (!preempted) console.log(`${APP}: display yielded to higher-priority status`);
      preempted = true;
      drawnElements = {};
    }
  }
}

function clearWheelTimers(): void {
  if (wheelTimer !== null) {
    clearTimeout(wheelTimer);
    wheelTimer = null;
  }
  wheelBatchStart = 0;
}

function scheduleWheelRender(): void {
  const now = Date.now();
  if (wheelBatchStart === 0) wheelBatchStart = now;
  const elapsed = now - wheelBatchStart;
  const delay = Math.max(0, Math.min(WHEEL_DEBOUNCE_MS, WHEEL_MAX_WAIT_MS - elapsed));
  if (wheelTimer !== null) clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    wheelTimer = null;
    wheelBatchStart = 0;
    void render();
  }, delay);
}

function scheduleLoadMore(): void {
  if (loadMoreTimer !== null) clearTimeout(loadMoreTimer);
  loadMoreTimer = setTimeout(() => {
    loadMoreTimer = null;
    void maybeLoadMore();
  }, LOAD_MORE_DELAY_MS);
}

async function render(ledOverride: string | null = null): Promise<void> {
  clearWheelTimers();
  if (drawing) {
    drawAgain = true;
    return;
  }
  drawing = true;
  let pendingLed = ledOverride;
  try {
    do {
      drawAgain = false;
      const now = Date.now();
      const active = activeIssue();
      if (browsing && active !== null && now - lastInput > BROWSE_TIMEOUT) {
        browsing = false;
      }
      if (pendingConfirm !== null && now >= confirmUntil) {
        pendingConfirm = null;
      }
      if (toast !== null && now >= toastUntil) {
        toast = null;
      }
      const state = {
        now,
        configured: config.apiKey !== "",
        authError,
        loaded,
        loadingMore,
        busyAction,
        error: lastError,
        updated: stored.updated,
        issues,
        active,
        browsing: active === null ? true : browsing,
        selectedIndex,
        hasMore: hasMoreIssues(),
        confirm: pendingConfirm,
        toast,
        addresses,
      };
      const front = frontFrame(state);
      const back = backFrame(state);
      const led = pendingLed ?? front.led;
      pendingLed = null;
      // Send front and back changes together in one HTTP request to keep scrolling snappy.
      drawnElements = await sendFrame([...front.elements, ...back], drawnElements, led);
      if (preempted) {
        preempted = false;
        console.log(`${APP}: display restored`);
      }
    } while (drawAgain && !stopped);
  } catch (e) {
    if (isPriorityConflict(e)) {
      if (!preempted) console.log(`${APP}: display yielded to higher-priority status`);
      preempted = true;
      drawnElements = {};
    } else {
      report(e);
      await forgetScreens().catch(report);
    }
  } finally {
    drawing = false;
  }
}

// ---------------------------------------------------------------------------
// Linear sync & mutations

async function syncIssues(force = false): Promise<void> {
  if (syncing || mutating || stopped || config.apiKey === "") return;
  const now = Date.now();
  if (!force && now - lastInput < QUIET_AFTER_INPUT) return;

  if (config.demo) {
    if (!loaded || force) {
      workspace = "demo";
      issues = demoIssues();
      buckets = [];
      const grabbed = pickActiveIssue(issues, activeId);
      activeId = grabbed ? grabbed.id : null;
      if (activeId !== null && !browsing) {
        const idx = issues.findIndex((x) => x.id === activeId);
        if (idx >= 0) selectedIndex = idx;
      }
      clampSelection();
      loaded = true;
      authError = false;
      lastError = "";
      stored.updated = Date.now();
      nextSyncAt = Date.now() + config.refreshMinutes * MIN;
    }
    void render();
    return;
  }

  syncing = true;
  try {
    const res = await fetchInitialIssues(config.apiKey, config.includeBacklog);
    if (res.error === "") {
      const prevFocusedId = issues[selectedIndex]?.id ?? null;
      if (res.workspace !== "") workspace = res.workspace;
      issues = res.issues;
      buckets = res.buckets;
      for (const tid in res.teamStates) {
        teamStates[tid] = res.teamStates[tid];
      }
      authError = false;
      lastError = "";
      loaded = true;
      failures = 0;
      const grabbed = pickActiveIssue(issues, activeId);
      activeId = grabbed ? grabbed.id : null;
      if (prevFocusedId !== null) {
        const nextIdx = issues.findIndex((x) => x.id === prevFocusedId);
        if (nextIdx >= 0) selectedIndex = nextIdx;
      } else if (activeId !== null) {
        const activeIdx = issues.findIndex((x) => x.id === activeId);
        if (activeIdx >= 0) selectedIndex = activeIdx;
      }
      clampSelection();
      persist(Date.now());
      nextSyncAt = Date.now() + config.refreshMinutes * MIN;
      console.log(
        `${APP}: synced ${issues.length} issues${activeId ? `, active=${activeIssue()?.identifier}` : ""}`,
      );
    } else {
      authError = res.authError;
      lastError = res.error;
      loaded = true;
      failures += 1;
      nextSyncAt =
        Date.now() + RETRY_MIN[Math.min(failures - 1, RETRY_MIN.length - 1)] * MIN;
      console.error(`${APP}: sync failed: ${res.error}`);
    }
  } catch (e) {
    report(e);
    lastError = e instanceof Error ? e.message.slice(0, 40) : "sync error";
    loaded = true;
    failures += 1;
    nextSyncAt = Date.now() + RETRY_MIN[0] * MIN;
  } finally {
    syncing = false;
  }
  void render();
}

async function maybeLoadMore(): Promise<void> {
  if (loadingMore || syncing || mutating || stopped || config.demo || config.apiKey === "") return;
  const bucket = bucketNeedingMore(issues, buckets, selectedIndex, 1);
  if (bucket === null) return;
  loadingMore = true;
  void render();
  try {
    const res = await fetchMoreBucket(config.apiKey, bucket, config.includeBacklog);
    if (res.error === "") {
      buckets = buckets.map((b) => (b.priority === res.bucket.priority ? res.bucket : b));
      if (res.added.length > 0) {
        const prevFocusedId = issues[selectedIndex]?.id ?? null;
        issues = mergeIssues(issues, res.added);
        if (prevFocusedId !== null) {
          const idx = issues.findIndex((x) => x.id === prevFocusedId);
          if (idx >= 0) selectedIndex = idx;
        }
        clampSelection();
        persist(stored.updated);
      }
    } else {
      console.error(`${APP}: load more p${bucket.priority} failed: ${res.error}`);
    }
  } catch (e) {
    report(e);
  } finally {
    loadingMore = false;
  }
  void render();
}

async function resolveTargetStateId(
  teamId: string,
  targetType: "unstarted" | "started" | "completed",
): Promise<{ state: WorkflowStateNode | null; error: string }> {
  let states = teamStates[teamId];
  if (states === undefined) {
    const res = await fetchTeamWorkflowStates(config.apiKey, teamId);
    if (res.error !== "") return { state: null, error: res.error };
    if (res.states.length === 0) return { state: null, error: "" };
    states = res.states;
    teamStates[teamId] = states;
    persist(stored.updated);
  }
  return { state: pickWorkflowState(states, targetType), error: "" };
}

async function markInProgress(issue: Issue): Promise<void> {
  if (mutating) return;
  if (issue.stateType === "started") {
    activeId = issue.id;
    browsing = false;
    persist(stored.updated);
    void render("#F2453DFF");
    return;
  }

  mutating = true;
  busyAction = `Start ${issue.identifier}`;
  void render();

  try {
    if (config.demo) {
      const updated: Issue = {
        ...issue,
        stateId: "st-started",
        stateName: "In Progress",
        stateType: "started",
        updatedAt: new Date().toISOString(),
      };
      issues = sortByUrgency(issues.map((x) => (x.id === issue.id ? updated : x)));
      activeId = updated.id;
      const idx = issues.findIndex((x) => x.id === updated.id);
      if (idx >= 0) selectedIndex = idx;
      browsing = false;
      busyAction = "";
      void render("#F2453DFF");
      return;
    }

    const resolved = await resolveTargetStateId(issue.teamId, "started");
    if (resolved.state === null) {
      busyAction = "";
      showToast({
        kind: "error",
        title: resolved.error !== "" ? "Start failed" : "No In Progress",
        subtitle: resolved.error !== "" ? resolved.error : `Team ${issue.teamKey}`,
      });
      return;
    }
    const state = resolved.state;

    const res = await updateIssueState(config.apiKey, issue.id, state.id);
    busyAction = "";
    if (res.error !== "") {
      showToast({ kind: "error", title: "Start failed", subtitle: res.error });
      return;
    }
    const updated: Issue = res.issue ?? {
      ...issue,
      stateId: state.id,
      stateName: state.name,
      stateType: "started",
      updatedAt: new Date().toISOString(),
    };
    issues = sortByUrgency(issues.map((x) => (x.id === issue.id ? updated : x)));
    activeId = updated.id;
    const idx = issues.findIndex((x) => x.id === updated.id);
    if (idx >= 0) selectedIndex = idx;
    browsing = false;
    persist(Date.now());
    void render("#F2453DFF");
  } catch (e) {
    report(e);
    busyAction = "";
    showToast({ kind: "error", title: "Start failed", subtitle: "Check Wi-Fi" });
  } finally {
    mutating = false;
  }
}

async function markDone(issue: Issue): Promise<void> {
  if (mutating) return;
  mutating = true;
  busyAction = `Done ${issue.identifier}`;
  void render();

  try {
    if (!config.demo) {
      const resolved = await resolveTargetStateId(issue.teamId, "completed");
      if (resolved.state === null) {
        busyAction = "";
        showToast({
          kind: "error",
          title: resolved.error !== "" ? "Complete failed" : "No Done state",
          subtitle: resolved.error !== "" ? resolved.error : `Team ${issue.teamKey}`,
        });
        return;
      }
      const res = await updateIssueState(config.apiKey, issue.id, resolved.state.id);
      if (res.error !== "") {
        busyAction = "";
        showToast({ kind: "error", title: "Complete failed", subtitle: res.error });
        return;
      }
    }

    busyAction = "";
    issues = issues.filter((x) => x.id !== issue.id);
    const nextActive = pickActiveIssue(issues, null);
    activeId = nextActive ? nextActive.id : null;
    if (activeId !== null) {
      const idx = issues.findIndex((x) => x.id === activeId);
      selectedIndex = idx >= 0 ? idx : 0;
      browsing = false;
    } else {
      clampSelection();
      browsing = true;
    }
    persist(Date.now());

    if (config.sound) {
      device
        .PlayAudio({ application_name: APP, stock_path: "shared/sounds/calendar_event_starts.snd" })
        .catch(() => {
          // Ignore if sound asset is unavailable on a firmware build.
        });
    }
    showToast({ kind: "done", title: `Done ${issue.identifier}`, subtitle: issue.title }, 2400);
    void maybeLoadMore();
  } catch (e) {
    report(e);
    busyAction = "";
    showToast({ kind: "error", title: "Complete failed", subtitle: "Check Wi-Fi" });
  } finally {
    mutating = false;
  }
}

async function pauseIssue(issue: Issue): Promise<void> {
  if (mutating) return;
  mutating = true;
  busyAction = `Pause ${issue.identifier}`;
  void render();

  try {
    let updated: Issue;
    if (config.demo) {
      updated = {
        ...issue,
        stateId: "st-todo",
        stateName: "Todo",
        stateType: "unstarted",
        updatedAt: new Date().toISOString(),
      };
    } else {
      const resolved = await resolveTargetStateId(issue.teamId, "unstarted");
      if (resolved.state === null) {
        busyAction = "";
        showToast({
          kind: "error",
          title: resolved.error !== "" ? "Pause failed" : "No Todo state",
          subtitle: resolved.error !== "" ? resolved.error : `Team ${issue.teamKey}`,
        });
        return;
      }
      const res = await updateIssueState(config.apiKey, issue.id, resolved.state.id);
      if (res.error !== "") {
        busyAction = "";
        showToast({ kind: "error", title: "Pause failed", subtitle: res.error });
        return;
      }
      updated = res.issue ?? {
        ...issue,
        stateId: resolved.state.id,
        stateName: resolved.state.name,
        stateType: "unstarted",
        updatedAt: new Date().toISOString(),
      };
    }

    busyAction = "";
    issues = sortByUrgency(issues.map((x) => (x.id === issue.id ? updated : x)));
    const nextActive = pickActiveIssue(issues, activeId === issue.id ? null : activeId);
    activeId = nextActive ? nextActive.id : null;
    const pausedIdx = issues.findIndex((x) => x.id === updated.id);
    if (activeId !== null) {
      const activeIdx = issues.findIndex((x) => x.id === activeId);
      selectedIndex = activeIdx >= 0 ? activeIdx : 0;
      browsing = false;
    } else {
      selectedIndex = pausedIdx >= 0 ? pausedIdx : 0;
      clampSelection();
      browsing = true;
    }
    persist(Date.now());
    showToast(
      { kind: "info", title: `Paused ${updated.identifier}`, subtitle: updated.stateName || "Todo" },
      2000,
    );
  } catch (e) {
    report(e);
    busyAction = "";
    showToast({ kind: "error", title: "Pause failed", subtitle: "Check Wi-Fi" });
  } finally {
    mutating = false;
  }
}

async function openOnComputer(issue: Issue): Promise<void> {
  if (opening || mutating) return;
  opening = true;
  try {
    if (config.openerUrl === "") {
      // Pick up opener settings saved after app launch without requiring a restart.
      const fresh = configFrom(await loadValues());
      if (fresh.openerUrl !== "") {
        config = { ...config, openerUrl: fresh.openerUrl, openerToken: fresh.openerToken };
      }
    }
    if (config.openerUrl === "") {
      showToast({ kind: "error", title: "No computer set", subtitle: "Set Opener URL" }, 2400);
      return;
    }
    const url = issueDeepLink(workspace, issue.identifier);
    if (url === null) {
      showToast({ kind: "error", title: "No workspace", subtitle: "Hold OK to sync" }, 2200);
      return;
    }
    const res = await sendOpenUrl(config.openerUrl, config.openerToken, url);
    if (res.ok) {
      showToast({ kind: "info", title: `Opened ${issue.identifier}`, subtitle: "On computer" }, 1800);
    } else {
      showToast({ kind: "error", title: "Open failed", subtitle: res.error }, 2400);
    }
  } catch (e) {
    report(e);
    showToast({ kind: "error", title: "Open failed", subtitle: "Check link" }, 2400);
  } finally {
    opening = false;
  }
}

// ---------------------------------------------------------------------------
// Input handling

const ACTIVE_MENU_OPTIONS: readonly ConfirmOption[] = [
  { action: "done", label: "DONE", detail: "Mark Done" },
  { action: "pause", label: "PAUSE", detail: "Back to Todo" },
  { action: "cancel", label: "BACK", detail: "Cancel" },
];

const START_MENU_OPTIONS: readonly ConfirmOption[] = [
  { action: "start", label: "START", detail: "In Progress" },
  { action: "cancel", label: "BACK", detail: "Cancel" },
];

function askConfirm(menu: "active" | "start", issue: Issue): void {
  pendingConfirm = {
    issue,
    options: menu === "active" ? ACTIVE_MENU_OPTIONS : START_MENU_OPTIONS,
    selectedIndex: 0,
  };
  confirmUntil = Date.now() + CONFIRM_TIMEOUT;
  toast = null;
  void render();
}

function onInput(event: BusyInputEvent, quit: () => void): void {
  const now = Date.now();
  lastInput = now;

  if (mutating) return;

  // Confirmation menu: wheel cycles options, OK/Start confirms selected option, Back cancels.
  if (pendingConfirm !== null) {
    if (event.key === "encoder") {
      const n = pendingConfirm.options.length;
      pendingConfirm = {
        ...pendingConfirm,
        selectedIndex: (pendingConfirm.selectedIndex + event.delta + n) % n,
      };
      confirmUntil = now + CONFIRM_TIMEOUT;
      scheduleWheelRender();
      return;
    }
    if (event.action !== "short") return;
    if (event.key === "back") {
      pendingConfirm = null;
      void render();
      return;
    }
    if (event.key === "ok" || event.key === "start") {
      const confirmed = pendingConfirm;
      const chosen = confirmed.options[confirmed.selectedIndex];
      pendingConfirm = null;
      if (chosen.action === "done") void markDone(confirmed.issue);
      else if (chosen.action === "pause") void pauseIssue(confirmed.issue);
      else if (chosen.action === "start") void markInProgress(confirmed.issue);
      else void render();
    }
    return;
  }

  if (event.key === "encoder") {
    if (issues.length === 0) return;
    const active = activeIssue();
    if (!browsing && active !== null) {
      // Enter browsing mode from the active issue's slot, stepping immediately in the wheel direction.
      const activeIdx = issues.findIndex((x) => x.id === active.id);
      selectedIndex = activeIdx >= 0 ? activeIdx : 0;
      browsing = true;
    }
    toast = null;
    selectedIndex = Math.min(Math.max(selectedIndex + event.delta, 0), issues.length - 1);
    scheduleWheelRender();
    scheduleLoadMore();
    return;
  }

  if (event.action === "long" && event.key === "ok") {
    if (config.apiKey === "") return;
    lastInput = 0;
    showToast({ kind: "info", title: "Syncing Linear", subtitle: "Fetching My Issues" }, 1800);
    void loadValues().then((values) => {
      if (values !== null) {
        const fresh = configFrom(values);
        config = { ...config, openerUrl: fresh.openerUrl, openerToken: fresh.openerToken };
      }
      void syncIssues(true);
    });
    return;
  }

  if (event.action !== "short") return;

  if (event.key === "back") {
    if (toast !== null) {
      toast = null;
      void render();
      return;
    }
    if (browsing && activeIssue() !== null) {
      browsing = false;
      void render();
      return;
    }
    quit();
    return;
  }

  if (issues.length === 0) return;

  const active = activeIssue();
  const focused = issues[Math.min(Math.max(selectedIndex, 0), issues.length - 1)];

  if (event.key === "start") {
    if (active !== null && (!browsing || focused.id === active.id)) {
      askConfirm("active", active);
    } else if (focused.stateType === "started") {
      askConfirm("active", focused);
    } else {
      askConfirm("start", focused);
    }
    return;
  }

  if (event.key === "ok") {
    const target = active !== null && !browsing ? active : focused;
    void openOnComputer(target);
  }
}

// ---------------------------------------------------------------------------
// Setup help polling (when unconfigured or key rejected)

async function webAddresses(): Promise<WebAddress[]> {
  const wifi = await device.GetJson<{ state?: string; ip_config?: { address?: string } }>(
    "wifi/status",
  );
  const access = await device.GetJson<{ mode?: string }>("access");
  const power = await device.GetJson<{ usb_voltage?: number }>("status/power");
  const out: WebAddress[] = [];
  const wifiAddress = wifi?.ip_config?.address;
  if (wifi?.state === "connected" && wifiAddress && access?.mode === "enabled") {
    out.push({ how: "Wi-Fi", address: wifiAddress });
  }
  if ((power?.usb_voltage ?? 0) > 4000) out.push({ how: "USB", address: USB_ADDRESS });
  return out;
}

function applyConfig(values: Awaited<ReturnType<typeof loadValues>>): void {
  config = configFrom(values);
  teamStates = {};
  buckets = [];
  authError = false;
  lastError = "";
  failures = 0;

  if (config.apiKey === "") {
    workspace = "";
    issues = [];
    activeId = null;
    loaded = false;
    return;
  }

  if (config.demo) {
    workspace = "demo";
    issues = demoIssues();
    const grabbed = pickActiveIssue(issues, null);
    activeId = grabbed ? grabbed.id : null;
    selectedIndex = 0;
    browsing = activeId === null;
    loaded = true;
    stored = { keyHash: "demo", updated: Date.now(), workspace, activeId, issues, teamStates: {} };
    nextSyncAt = Date.now() + config.refreshMinutes * MIN;
    return;
  }

  stored = loadStore(config.apiKey);
  workspace = stored.workspace;
  teamStates = { ...stored.teamStates };
  issues = sortByUrgency(stored.issues);
  const grabbed = pickActiveIssue(issues, stored.activeId);
  activeId = grabbed ? grabbed.id : null;
  if (activeId !== null) {
    const idx = issues.findIndex((x) => x.id === activeId);
    selectedIndex = idx >= 0 ? idx : 0;
    browsing = false;
  } else {
    selectedIndex = 0;
    browsing = true;
  }
  loaded = stored.updated > 0;
  nextSyncAt = Date.now();
}

async function checkHelp(): Promise<void> {
  if (helpChecking) return;
  helpChecking = true;
  try {
    helpCheckedAt = Date.now();
    const values = await loadValues();
    const next = configFrom(values);
    if (next.apiKey !== "" && next.apiKey !== config.apiKey) {
      applyConfig(values);
      console.log(`${APP}: API key updated`);
      void syncIssues(true);
    } else {
      addresses = await webAddresses();
    }
    void render();
  } finally {
    helpChecking = false;
  }
}

// ---------------------------------------------------------------------------
// Entry point (must not export anything)

async function main(): Promise<void> {
  const values = await loadValues();
  applyConfig(values);
  addresses = await webAddresses();
  helpCheckedAt = Date.now();
  console.log(
    `${APP}: started (${config.demo ? "demo" : config.apiKey ? "configured" : "unconfigured"})`,
  );
  void render();
  if (config.apiKey !== "" && !config.demo) {
    void syncIssues(true);
  }

  const timer = setInterval(() => {
    const t = Date.now();
    if (pendingConfirm !== null && t >= confirmUntil) {
      pendingConfirm = null;
      void render();
    }
    if (toast !== null && t >= toastUntil) {
      toast = null;
      void render();
    }
    if (browsing && activeIssue() !== null && t - lastInput > BROWSE_TIMEOUT) {
      browsing = false;
      void render();
    }
    if (config.apiKey !== "" && !authError && t >= nextSyncAt) {
      void syncIssues(false);
    }
    if ((config.apiKey === "" || authError) && t - helpCheckedAt > HELP_REFRESH) {
      void checkHelp();
    }
    void checkDisplayOwnership();
  }, TICK_MS);

  const unbind = listen("input", (event) => {
    if (stopped) return;
    onInput(event, () => {
      stopped = true;
      clearInterval(timer);
      clearWheelTimers();
      if (loadMoreTimer !== null) {
        clearTimeout(loadMoreTimer);
        loadMoreTimer = null;
      }
      setTimeout(unbind, 0);
    });
  });
}

main().catch(report);
