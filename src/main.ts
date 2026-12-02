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
import { configFrom, pauseActionDetail, startActionDetail, type Config } from "./config.ts";
import { demoIssues } from "./demo.ts";
import { USB_ADDRESS, type WebAddress } from "./help.ts";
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
  sortByUrgency,
  updateIssue,
  type ActiveCycleInfo,
  type BucketCursor,
  type Issue,
  type IssueLabelNode,
  type IssueUpdatePatch,
  type PickActiveOptions,
  type WorkflowStateNode,
} from "./linear.ts";
import { sendOpenUrl } from "./opener.ts";
import {
  backFrame,
  CELEBRATION_FRAMES,
  frontFrame,
  frontScrubElements,
  frontTickerElements,
  splitTitleChunks,
  TITLE_PREARM_DELAY_MS,
  titleSlideDurationMs,
  type ConfirmOption,
  type DoneCelebration,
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
/** Delay after the last wheel notch before doing a full issue reload (while f_thumb scrubs live). */
const WHEEL_SETTLE_MS = 160;
/** Wait until the wheel settles before triggering lazy network pagination. */
const LOAD_MORE_DELAY_MS = 300;
const CELEBRATION_STEP_MS = 160;
const CELEBRATION_HOLD_MS = 1800;
const TITLE_HOLD_MS = 2200;
/**
 * Measured firmware stop lead time (ms) when halting a 3600 px/min LVGL scroll
 * animation over localhost HTTP on BUSY Bar.
 */
const TITLE_SLIDE_STOP_BIAS_MS = 690;
/** Extra lead (ms) when the landing draw also adds a 2x4 XPM2 arrow (`page 0` or `page 1`). */
const TITLE_LANDING_ARROW_BIAS_MS = 60;
const RETRY_MIN = [1, 3, 10];

let config: Config = configFrom(null);
let stored: StoredState = {
  keyHash: "",
  updated: 0,
  workspace: "",
  activeId: null,
  pinnedActiveId: null,
  dismissedIds: [],
  issues: [],
  teamStates: {},
  teamCycles: {},
  celebratedIds: [],
};
let workspace = "";
let issues: Issue[] = [];
let celebratedIds: string[] = [];
let dismissedIds: string[] = [];
let pinnedActiveId: string | null = null;
let buckets: BucketCursor[] = [];
let teamStates: Record<string, WorkflowStateNode[]> = {};
let teamCycles: Record<string, ActiveCycleInfo | null> = {};
let onItLabels: IssueLabelNode[] = [];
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
let celebration: DoneCelebration | null = null;
let celebrationTimer: ReturnType<typeof setTimeout> | null = null;
let titleKey = "";
let titlePage = 0;
let titleSliding = false;
let titleAdvancing = false;
let titleTimer: ReturnType<typeof setTimeout> | null = null;
/** Smoothed round-trip time (ms) for fast-path 1-3 element ticker draws on the bar (0 until measured). */
let tickerDrawMs = 0;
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
let wheelScrubDirty = false;
let loadMoreTimer: ReturnType<typeof setTimeout> | null = null;

const report = (e: unknown) =>
  console.error(`${APP}: ${e instanceof Error ? e.message : String(e)}`);

function isPriorityConflict(e: unknown): boolean {
  return e instanceof DeviceHttpError && e.status === 409;
}

function activeIssue(): Issue | null {
  if (activeId === null) return null;
  for (let i = 0; i < issues.length; i += 1) {
    if (issues[i].id === activeId) return issues[i];
  }
  return null;
}

function activePickOptions(): PickActiveOptions {
  const autoGrabStarted =
    config.startAction === "in_progress" || config.startAction === "in_progress_cycle";
  return {
    onItLabel: config.onItLabel,
    pinnedId: pinnedActiveId,
    dismissedIds,
    autoGrabStarted,
  };
}

function dismissIssue(id: string): void {
  if (dismissedIds.indexOf(id) < 0) dismissedIds.push(id);
  if (dismissedIds.length > 24) dismissedIds = dismissedIds.slice(-24);
}

function undismissIssue(id: string): void {
  const idx = dismissedIds.indexOf(id);
  if (idx >= 0) dismissedIds.splice(idx, 1);
}

function withLocalLabel(issue: Issue, addLabel: string, removeLabel: string): Issue {
  const existing = issue.labelNames ? [...issue.labelNames] : issue.labelName ? [issue.labelName] : [];
  const removeKey = removeLabel.trim().toLowerCase();
  const next =
    removeKey !== ""
      ? existing.filter((l) => l.trim().toLowerCase() !== removeKey)
      : existing;
  const addTrim = addLabel.trim();
  if (addTrim !== "" && !next.some((l) => l.trim().toLowerCase() === addTrim.toLowerCase())) {
    next.push(addTrim);
  }
  return { ...issue, labelNames: next, labelName: next[0] ?? "" };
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

function rememberCelebrated(ids: readonly string[]): void {
  for (let i = 0; i < ids.length; i += 1) {
    const id = ids[i];
    if (celebratedIds.indexOf(id) < 0) celebratedIds.push(id);
  }
  if (celebratedIds.length > 24) {
    celebratedIds = celebratedIds.slice(-24);
  }
}

function stopCelebration(): void {
  if (celebrationTimer !== null) {
    clearTimeout(celebrationTimer);
    celebrationTimer = null;
  }
  celebration = null;
}

function playDoneSound(): void {
  if (!config.sound) return;
  device
    .PlayAudio({ application_name: APP, stock_path: "shared/sounds/calendar_event_starts.snd" })
    .catch(() => {
      // Ignore if sound asset is unavailable on a firmware build.
    });
}

function advanceCelebration(): void {
  celebrationTimer = null;
  if (stopped || celebration === null) return;
  const nextFrame = celebration.frame + 1;
  if (nextFrame >= CELEBRATION_FRAMES) {
    celebration = null;
    void render();
    return;
  }
  celebration = { ...celebration, frame: nextFrame };
  const waitMs = nextFrame === CELEBRATION_FRAMES - 1 ? CELEBRATION_HOLD_MS : CELEBRATION_STEP_MS;
  void render().then(() => {
    if (stopped || celebration === null || celebration.frame !== nextFrame) return;
    celebrationTimer = setTimeout(advanceCelebration, waitMs);
  });
}

function startCelebration(identifier: string, title: string, extraCount = 0): void {
  stopCelebration();
  toast = null;
  playDoneSound();
  celebration = { identifier, title, extraCount, frame: 0 };
  void render().then(() => {
    if (stopped || celebration === null || celebration.frame !== 0) return;
    celebrationTimer = setTimeout(advanceCelebration, CELEBRATION_STEP_MS);
  });
}

function showToast(banner: ToastBanner, ms = 2200): void {
  toast = banner;
  toastUntil = Date.now() + ms;
  void render();
}

function persist(updated: number): void {
  if (config.demo) return;
  stored = {
    keyHash: stored.keyHash,
    updated,
    workspace,
    activeId,
    pinnedActiveId,
    dismissedIds,
    issues,
    teamStates,
    teamCycles,
    celebratedIds,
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

function stopTitleTicker(): void {
  if (titleTimer !== null) {
    clearTimeout(titleTimer);
    titleTimer = null;
  }
}

function displayedFrontIssue(
  active: Issue | null,
  effectiveBrowsing: boolean,
): { key: string; issue: Issue; activeMode: boolean; isCurrent: boolean } | null {
  if (
    stopped ||
    config.apiKey === "" ||
    authError ||
    busyAction !== "" ||
    celebration !== null ||
    toast !== null ||
    pendingConfirm !== null ||
    issues.length === 0
  ) {
    return null;
  }
  const activeMode = active !== null && !effectiveBrowsing;
  const issue = activeMode
    ? active!
    : issues[Math.min(Math.max(selectedIndex, 0), issues.length - 1)];
  const isCurrent = active !== null && active.id === issue.id;
  return {
    key: `${activeMode ? "a" : "b"}:${issue.id}:${issue.title}`,
    issue,
    activeMode,
    isCurrent,
  };
}

/**
 * Ultra-low-latency fast path for title ticker transitions: diffs and sends ONLY the
 * 1-3 changed ticker elements (`f_arr_l`, `f_title`, `f_arr_r`) without rebuilding
 * full front/back XPM frames, slashing latency and jitter so slides land cleanly.
 */
async function drawTitleTicker(
  issue: Issue,
  activeMode: boolean,
  isCurrent: boolean,
): Promise<boolean> {
  if (drawing || preempted || drawnElements.f_title === undefined) {
    await render();
    return false;
  }
  const elements = frontTickerElements(issue, activeMode, isCurrent, {
    page: titlePage,
    sliding: titleSliding,
  });
  const changed: Element[] = [];
  const nextJson: Record<string, string> = {};
  for (let i = 0; i < elements.length; i += 1) {
    const e = elements[i];
    const json = JSON.stringify(e);
    nextJson[e.id] = json;
    if (drawnElements[e.id] !== json) changed.push(e);
  }
  if (changed.length === 0) return true;

  drawing = true;
  let needScrub = false;
  let needFullRender = false;
  try {
    await device.DisplayDraw({
      application_name: APP,
      priority: DRAW_PRIORITY,
      elements: changed,
    });
    for (const id in nextJson) drawnElements[id] = nextJson[id];
  } catch (e) {
    if (isPriorityConflict(e)) {
      if (!preempted) console.log(`${APP}: display yielded to higher-priority status`);
      preempted = true;
      stopTitleTicker();
      drawnElements = {};
    } else {
      report(e);
      await forgetScreens().catch(report);
    }
    return false;
  } finally {
    drawing = false;
    needScrub = wheelScrubDirty && wheelTimer !== null && !stopped;
    wheelScrubDirty = false;
    needFullRender = !needScrub && drawAgain && !stopped;
  }
  if (needScrub) void flushWheelScrub();
  else if (needFullRender) void render();
  return true;
}

function advanceTitleTicker(): void {
  titleTimer = null;
  if (stopped || wheelTimer !== null || preempted) return;
  const active = activeIssue();
  const cur = displayedFrontIssue(active, active === null ? true : browsing);
  if (cur === null || cur.key !== titleKey) {
    syncTitleTicker();
    return;
  }
  const chunks = splitTitleChunks(cur.issue.title);
  if (chunks.length <= 1) {
    titlePage = 0;
    titleSliding = false;
    return;
  }
  if (!titleSliding) {
    titlePage = (titlePage + 1) % chunks.length;
    titleSliding = true;
  } else {
    titleSliding = false;
  }
  const expectedKey = titleKey;
  const expectedPage = titlePage;
  const expectedSliding = titleSliding;
  const startedAt = Date.now();
  titleAdvancing = true;
  void drawTitleTicker(cur.issue, cur.activeMode, cur.isCurrent).then((fast) => {
    titleAdvancing = false;
    if (
      stopped ||
      wheelTimer !== null ||
      preempted ||
      titleKey !== expectedKey ||
      titlePage !== expectedPage ||
      titleSliding !== expectedSliding
    ) {
      return;
    }
    const rtt = Math.max(0, Date.now() - startedAt);
    if (fast && rtt > 0 && rtt < 2000) {
      tickerDrawMs = tickerDrawMs === 0 ? rtt : Math.round(tickerDrawMs * 0.65 + rtt * 0.35);
    }
    const drawEst = Math.round(0.5 * rtt + 0.5 * (tickerDrawMs > 0 ? tickerDrawMs : rtt));
    stopTitleTicker();
    titleTimer = setTimeout(advanceTitleTicker, tickerPhaseWaitMs(chunks, drawEst));
  });
}

/** Timer until the next ticker phase, compensating for draw latency and firmware stop lag. */
function tickerPhaseWaitMs(chunks: readonly { text: string; joinAfter: string }[], drawEst: number): number {
  const prevIdx = (titlePage - 1 + chunks.length) % chunks.length;
  if (!titleSliding) {
    // Next slide draw pre-arms with TITLE_PREARM_DELAY_MS of static hold.
    return Math.max(300, TITLE_HOLD_MS - TITLE_PREARM_DELAY_MS - drawEst);
  }
  const arrowBias = titlePage === 0 || titlePage === 1 ? TITLE_LANDING_ARROW_BIAS_MS : 0;
  return Math.max(
    10,
    TITLE_PREARM_DELAY_MS +
      titleSlideDurationMs(chunks, prevIdx, titlePage, 2) -
      drawEst -
      TITLE_SLIDE_STOP_BIAS_MS -
      arrowBias,
  );
}

function syncTitleTicker(): void {
  if (titleAdvancing) return;
  const active = activeIssue();
  const cur = displayedFrontIssue(active, active === null ? true : browsing);
  if (cur === null) {
    stopTitleTicker();
    titleKey = "";
    titlePage = 0;
    titleSliding = false;
    return;
  }
  if (cur.key !== titleKey) {
    stopTitleTicker();
    titleKey = cur.key;
    titlePage = 0;
    titleSliding = false;
  }
  const chunks = splitTitleChunks(cur.issue.title);
  if (chunks.length <= 1) {
    stopTitleTicker();
    titlePage = 0;
    titleSliding = false;
    return;
  }
  titlePage = titlePage % chunks.length;
  if (titleTimer === null && wheelTimer === null && !preempted) {
    const drawEst = tickerDrawMs > 0 ? tickerDrawMs : 350;
    titleTimer = setTimeout(advanceTitleTicker, tickerPhaseWaitMs(chunks, drawEst));
  }
}

/**
 * Lightweight probe to detect when a higher-priority status (such as ON CALL)
 * has evicted our canvas, without disturbing scrolling text animations.
 */
async function checkDisplayOwnership(): Promise<void> {
  if (drawing || stopped || wheelTimer !== null || celebration !== null || titleSliding) return;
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
      stopTitleTicker();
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
  wheelScrubDirty = false;
}

/**
 * Immediate lightweight wheel-scrub update: moves `f_thumb` and dims y=0..14 (`f_dim`)
 * right away (while halting any active 60fps title scroll), so even a single click gives
 * instant scrollbar + loading feedback right before the full re-render lands.
 */
async function flushWheelScrub(): Promise<void> {
  if (stopped || preempted || issues.length === 0 || pendingConfirm !== null || wheelTimer === null) {
    return;
  }
  if (drawing) {
    wheelScrubDirty = true;
    return;
  }
  const active = activeIssue();
  const idx = Math.min(Math.max(selectedIndex, 0), issues.length - 1);
  const issue = issues[idx];
  const isCurrent = active !== null && active.id === issue.id;
  const elements = frontScrubElements(idx, issues.length, hasMoreIssues(), isCurrent, true);
  if (titleSliding && drawnElements.f_title !== undefined) {
    // Stop 60fps LVGL title scrolling immediately so wheel updates don't queue behind redraws.
    titleSliding = false;
    try {
      const prevTitle = JSON.parse(drawnElements.f_title) as Record<string, unknown>;
      if (prevTitle.scroll_rate !== undefined) {
        delete prevTitle.scroll_rate;
        delete prevTitle.scroll_start_delay;
        delete prevTitle.scroll_repeat_delay;
        elements.push(prevTitle as unknown as Element);
      }
    } catch {
      // Ignore malformed cached JSON; full render will resync.
    }
  }
  const changed: Element[] = [];
  const nextJson: Record<string, string> = {};
  for (let i = 0; i < elements.length; i += 1) {
    const e = elements[i];
    const json = JSON.stringify(e);
    nextJson[e.id] = json;
    if (drawnElements[e.id] !== json) changed.push(e);
  }
  if (changed.length === 0) return;

  drawing = true;
  let needScrubAgain = false;
  let needFullRender = false;
  try {
    await device.DisplayDraw({
      application_name: APP,
      priority: DRAW_PRIORITY,
      elements: changed,
    });
    for (const id in nextJson) drawnElements[id] = nextJson[id];
  } catch (e) {
    if (isPriorityConflict(e)) {
      if (!preempted) console.log(`${APP}: display yielded to higher-priority status`);
      preempted = true;
      stopTitleTicker();
      drawnElements = {};
    } else {
      report(e);
      await forgetScreens().catch(report);
    }
    return;
  } finally {
    drawing = false;
    needScrubAgain = wheelScrubDirty && wheelTimer !== null && !stopped;
    wheelScrubDirty = false;
    needFullRender = !needScrubAgain && drawAgain && !stopped;
  }
  if (needScrubAgain) void flushWheelScrub();
  else if (needFullRender) void render();
}

function scheduleWheelBrowseRender(): void {
  stopTitleTicker();
  if (wheelTimer !== null) clearTimeout(wheelTimer);
  wheelTimer = setTimeout(() => {
    wheelTimer = null;
    wheelBatchStart = 0;
    wheelScrubDirty = false;
    void render();
  }, WHEEL_SETTLE_MS);
  void flushWheelScrub();
}

function scheduleWheelRender(): void {
  stopTitleTicker();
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
      const effectiveBrowsing = active === null ? true : browsing;
      const curFront = displayedFrontIssue(active, effectiveBrowsing);
      if (curFront === null) {
        stopTitleTicker();
        titleKey = "";
        titlePage = 0;
        titleSliding = false;
      } else if (curFront.key !== titleKey) {
        stopTitleTicker();
        titleKey = curFront.key;
        titlePage = 0;
        titleSliding = false;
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
        browsing: effectiveBrowsing,
        selectedIndex,
        hasMore: hasMoreIssues(),
        confirm: pendingConfirm,
        toast,
        celebration,
        titleTicker: { page: titlePage, sliding: titleSliding },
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
      stopTitleTicker();
      drawnElements = {};
    } else {
      report(e);
      await forgetScreens().catch(report);
    }
  } finally {
    drawing = false;
  }
  syncTitleTicker();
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
  let celebratedRemote = false;
  try {
    const prevIssues = issues;
    const prevUpdated = stored.updated;
    const hadBaseline = loaded && (prevIssues.length > 0 || prevUpdated > 0);
    const res = await fetchInitialIssues(config.apiKey, config.includeBacklog, fetch, config.onItLabel);
    if (res.error === "") {
      const prevFocusedId = issues[selectedIndex]?.id ?? null;
      if (res.workspace !== "") workspace = res.workspace;
      const changes = hadBaseline
        ? detectRemoteChanges(
            prevIssues,
            res.issues,
            res.recentlyCompleted,
            celebratedIds,
            prevUpdated,
            config.onItLabel,
          )
        : null;
      if (!hadBaseline) {
        rememberCelebrated(res.recentlyCompleted.map((x) => x.id));
      }

      issues = res.issues;
      buckets = res.buckets;
      for (const tid in res.teamStates) {
        teamStates[tid] = res.teamStates[tid];
      }
      for (const tid in res.teamCycles) {
        teamCycles[tid] = res.teamCycles[tid];
      }
      if (config.onItLabel !== "") {
        onItLabels = res.onItLabels;
      }
      authError = false;
      lastError = "";
      loaded = true;
      failures = 0;

      if (changes !== null) {
        for (let i = 0; i < changes.started.length; i += 1) {
          undismissIssue(changes.started[i].id);
        }
        for (let i = 0; i < changes.paused.length; i += 1) {
          if (changes.paused[i].stateType === "started") {
            dismissIssue(changes.paused[i].id);
          } else {
            undismissIssue(changes.paused[i].id);
          }
        }
        if (pinnedActiveId !== null && changes.paused.some((x) => x.id === pinnedActiveId)) {
          pinnedActiveId = null;
        }
      }
      if (pinnedActiveId !== null && !issues.some((x) => x.id === pinnedActiveId)) {
        pinnedActiveId = null;
      }

      const preferredActive =
        changes !== null && changes.started.length > 0 ? changes.started[0].id : activeId;
      const grabbed = pickActiveIssue(issues, preferredActive, activePickOptions());
      activeId = grabbed ? grabbed.id : null;
      if (activeId === null) {
        browsing = true;
      } else if (changes !== null && changes.started.length > 0 && activeId === changes.started[0].id) {
        browsing = false;
      }
      if (prevFocusedId !== null) {
        const nextIdx = issues.findIndex((x) => x.id === prevFocusedId);
        if (nextIdx >= 0) selectedIndex = nextIdx;
      } else if (activeId !== null) {
        const activeIdx = issues.findIndex((x) => x.id === activeId);
        if (activeIdx >= 0) selectedIndex = activeIdx;
      }
      clampSelection();

      if (changes !== null && changes.completed.length > 0) {
        rememberCelebrated(changes.completed.map((x) => x.id));
        persist(Date.now());
        nextSyncAt = Date.now() + config.refreshMinutes * MIN;
        if (pendingConfirm === null) {
          const latest = changes.completed[0];
          celebratedRemote = true;
          startCelebration(latest.identifier, latest.title, changes.completed.length - 1);
        }
      } else {
        persist(Date.now());
        nextSyncAt = Date.now() + config.refreshMinutes * MIN;
        if (changes !== null && pendingConfirm === null && celebration === null) {
          if (changes.started.length > 0) {
            const s = changes.started[0];
            showToast({ kind: "info", title: `Started ${s.identifier}`, subtitle: s.title }, 2400);
          } else if (changes.paused.length > 0) {
            const p = changes.paused[0];
            showToast(
              { kind: "info", title: `Paused ${p.identifier}`, subtitle: p.stateName || "Todo" },
              2200,
            );
          } else if (changes.added.length > 0) {
            const a = changes.added[0];
            showToast({ kind: "info", title: `New ${a.identifier}`, subtitle: a.title }, 2400);
          }
        }
      }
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
  if (!celebratedRemote) void render();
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

async function ensureTeamMeta(teamId: string): Promise<{ error: string }> {
  const hasStates = teamStates[teamId] !== undefined;
  const hasCycle = Object.prototype.hasOwnProperty.call(teamCycles, teamId);
  if (hasStates && hasCycle) return { error: "" };
  const res = await fetchTeamWorkflowStates(config.apiKey, teamId);
  if (res.error !== "") return { error: res.error };
  if (res.states.length > 0) teamStates[teamId] = res.states;
  teamCycles[teamId] = res.activeCycle;
  persist(stored.updated);
  return { error: "" };
}

async function resolveTargetStateId(
  teamId: string,
  targetType: "unstarted" | "started" | "completed",
): Promise<{ state: WorkflowStateNode | null; error: string }> {
  if (teamStates[teamId] === undefined) {
    const meta = await ensureTeamMeta(teamId);
    if (meta.error !== "") return { state: null, error: meta.error };
  }
  const states = teamStates[teamId];
  if (states === undefined || states.length === 0) return { state: null, error: "" };
  return { state: pickWorkflowState(states, targetType), error: "" };
}

async function resolveActiveCycle(
  teamId: string,
): Promise<{ cycle: ActiveCycleInfo | null; error: string }> {
  if (!Object.prototype.hasOwnProperty.call(teamCycles, teamId)) {
    const meta = await ensureTeamMeta(teamId);
    if (meta.error !== "") return { cycle: null, error: meta.error };
  }
  return { cycle: teamCycles[teamId] ?? null, error: "" };
}

async function resolveOnItLabel(
  teamId: string,
  createIfMissing: boolean,
): Promise<{ label: IssueLabelNode | null; error: string }> {
  if (config.onItLabel === "") return { label: null, error: "" };
  const res = await findOrCreateIssueLabel(
    config.apiKey,
    config.onItLabel,
    teamId,
    onItLabels,
    createIfMissing,
  );
  if (res.labels.length > 0) onItLabels = res.labels;
  return { label: res.label, error: res.error };
}

async function clearOnItLabelFromOthers(keepIssueId: string): Promise<void> {
  if (config.onItLabel === "") return;
  for (let i = 0; i < issues.length; i += 1) {
    const other = issues[i];
    if (other.id === keepIssueId || !hasIssueLabel(other, config.onItLabel)) continue;
    const resolved = await resolveOnItLabel(other.teamId, false);
    if (resolved.label === null) continue;
    const res = await updateIssue(config.apiKey, other.id, {
      removedLabelIds: [resolved.label.id],
    });
    if (res.error === "") {
      const cleaned = res.issue ?? withLocalLabel(other, "", config.onItLabel);
      issues = sortByUrgency(issues.map((x) => (x.id === other.id ? cleaned : x)));
    }
  }
}

async function startIssue(issue: Issue): Promise<void> {
  if (mutating) return;

  const wantInProgress =
    config.startAction === "in_progress" || config.startAction === "in_progress_cycle";
  const wantCycle =
    config.startAction === "in_progress_cycle" || config.startAction === "cycle_only";
  const wantLabel = config.onItLabel !== "";

  mutating = true;
  busyAction = `Start ${issue.identifier}`;
  void render();

  try {
    if (config.demo) {
      let updated: Issue = { ...issue, updatedAt: new Date().toISOString() };
      if (wantInProgress) {
        updated = {
          ...updated,
          stateId: "st-started",
          stateName: "In Progress",
          stateType: "started",
        };
      }
      if (wantCycle) {
        updated = {
          ...updated,
          cycleId: "demo-cyc-1",
          cycleName: "Cycle 12",
        };
      }
      if (wantLabel) {
        updated = withLocalLabel(updated, config.onItLabel, "");
      }
      issues = sortByUrgency(
        issues.map((x) => {
          if (x.id === issue.id) return updated;
          return wantLabel && hasIssueLabel(x, config.onItLabel)
            ? withLocalLabel(x, "", config.onItLabel)
            : x;
        }),
      );
      activeId = updated.id;
      pinnedActiveId = updated.id;
      undismissIssue(updated.id);
      const idx = issues.findIndex((x) => x.id === updated.id);
      if (idx >= 0) selectedIndex = idx;
      browsing = false;
      busyAction = "";
      void render("#F2453DFF");
      return;
    }

    const patch: IssueUpdatePatch = {};
    let targetState: WorkflowStateNode | null = null;
    let targetCycle: ActiveCycleInfo | null = null;
    let noCycleNote = false;

    if (wantInProgress && issue.stateType !== "started") {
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
      targetState = resolved.state;
      patch.stateId = targetState.id;
    }

    if (wantCycle) {
      const cyc = await resolveActiveCycle(issue.teamId);
      if (cyc.error !== "") {
        busyAction = "";
        showToast({ kind: "error", title: "Cycle lookup", subtitle: cyc.error });
        return;
      }
      if (cyc.cycle === null) {
        if (config.startAction === "cycle_only") {
          busyAction = "";
          showToast({
            kind: "error",
            title: "No active cycle",
            subtitle: `Team ${issue.teamKey}`,
          });
          return;
        }
        noCycleNote = true;
      } else {
        targetCycle = cyc.cycle;
        if ((issue.cycleId ?? "") !== targetCycle.id) {
          patch.cycleId = targetCycle.id;
        }
      }
    }

    if (wantLabel && !hasIssueLabel(issue, config.onItLabel)) {
      const lbl = await resolveOnItLabel(issue.teamId, true);
      if (lbl.error !== "" || lbl.label === null) {
        busyAction = "";
        showToast({
          kind: "error",
          title: "Label failed",
          subtitle: lbl.error !== "" ? lbl.error : config.onItLabel,
        });
        return;
      }
      patch.addedLabelIds = [lbl.label.id];
    }

    const hasPatch =
      patch.stateId !== undefined ||
      patch.cycleId !== undefined ||
      patch.addedLabelIds !== undefined;

    let updated: Issue = issue;
    if (hasPatch) {
      const res = await updateIssue(config.apiKey, issue.id, patch);
      if (res.error !== "") {
        busyAction = "";
        showToast({ kind: "error", title: "Start failed", subtitle: res.error });
        return;
      }
      updated = res.issue ?? {
        ...issue,
        ...(targetState
          ? { stateId: targetState.id, stateName: targetState.name, stateType: "started" as const }
          : {}),
        ...(targetCycle ? { cycleId: targetCycle.id, cycleName: targetCycle.name } : {}),
        updatedAt: new Date().toISOString(),
      };
      if (res.issue === null && wantLabel) {
        updated = withLocalLabel(updated, config.onItLabel, "");
      }
    }

    if (wantLabel) {
      await clearOnItLabelFromOthers(updated.id);
    }

    busyAction = "";
    issues = sortByUrgency(issues.map((x) => (x.id === issue.id ? updated : x)));
    activeId = updated.id;
    pinnedActiveId = updated.id;
    undismissIssue(updated.id);
    const idx = issues.findIndex((x) => x.id === updated.id);
    if (idx >= 0) selectedIndex = idx;
    browsing = false;
    persist(Date.now());
    if (noCycleNote) {
      showToast(
        { kind: "info", title: `Started ${updated.identifier}`, subtitle: "No active cycle" },
        2200,
      );
    } else {
      void render("#F2453DFF");
    }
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
      const patch: IssueUpdatePatch = { stateId: resolved.state.id };
      if (config.onItLabel !== "" && hasIssueLabel(issue, config.onItLabel)) {
        const lbl = await resolveOnItLabel(issue.teamId, false);
        if (lbl.label !== null) patch.removedLabelIds = [lbl.label.id];
      }
      const res = await updateIssue(config.apiKey, issue.id, patch);
      if (res.error !== "") {
        busyAction = "";
        showToast({ kind: "error", title: "Complete failed", subtitle: res.error });
        return;
      }
    }

    busyAction = "";
    issues = issues.filter((x) => x.id !== issue.id);
    if (pinnedActiveId === issue.id) pinnedActiveId = null;
    undismissIssue(issue.id);
    const nextActive = pickActiveIssue(issues, null, activePickOptions());
    activeId = nextActive ? nextActive.id : null;
    if (activeId !== null) {
      const idx = issues.findIndex((x) => x.id === activeId);
      selectedIndex = idx >= 0 ? idx : 0;
      browsing = false;
    } else {
      clampSelection();
      browsing = true;
    }
    rememberCelebrated([issue.id]);
    persist(Date.now());
    startCelebration(issue.identifier, issue.title);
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
  const wantTodo =
    config.pauseAction === "to_todo" || config.pauseAction === "to_todo_leave_cycle";
  const wantLeaveCycle =
    config.pauseAction === "to_todo_leave_cycle" || config.pauseAction === "leave_cycle_only";
  const wantRemoveLabel = config.onItLabel !== "" && hasIssueLabel(issue, config.onItLabel);
  const wasInCycle = (issue.cycleId ?? "") !== "";

  mutating = true;
  busyAction = `Pause ${issue.identifier}`;
  void render();

  try {
    let updated: Issue = issue;
    if (config.demo) {
      updated = { ...issue, updatedAt: new Date().toISOString() };
      if (wantTodo && issue.stateType === "started") {
        updated = {
          ...updated,
          stateId: "st-todo",
          stateName: "Todo",
          stateType: "unstarted",
        };
      }
      if (wantLeaveCycle) {
        updated = { ...updated, cycleId: "", cycleName: "" };
      }
      if (wantRemoveLabel) {
        updated = withLocalLabel(updated, "", config.onItLabel);
      }
    } else {
      const patch: IssueUpdatePatch = {};
      let targetState: WorkflowStateNode | null = null;

      if (wantTodo && issue.stateType === "started") {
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
        targetState = resolved.state;
        patch.stateId = targetState.id;
      }

      if (wantLeaveCycle && wasInCycle) {
        patch.cycleId = null;
      }

      if (wantRemoveLabel) {
        const lbl = await resolveOnItLabel(issue.teamId, false);
        if (lbl.error !== "") {
          busyAction = "";
          showToast({ kind: "error", title: "Label failed", subtitle: lbl.error });
          return;
        }
        if (lbl.label !== null) {
          patch.removedLabelIds = [lbl.label.id];
        }
      }

      const hasPatch =
        patch.stateId !== undefined ||
        patch.cycleId !== undefined ||
        patch.removedLabelIds !== undefined;

      if (hasPatch) {
        const res = await updateIssue(config.apiKey, issue.id, patch);
        if (res.error !== "") {
          busyAction = "";
          showToast({ kind: "error", title: "Pause failed", subtitle: res.error });
          return;
        }
        updated = res.issue ?? {
          ...issue,
          ...(targetState
            ? {
                stateId: targetState.id,
                stateName: targetState.name,
                stateType: "unstarted" as const,
              }
            : {}),
          ...(patch.cycleId === null ? { cycleId: "", cycleName: "" } : {}),
          updatedAt: new Date().toISOString(),
        };
        if (res.issue === null && wantRemoveLabel) {
          updated = withLocalLabel(updated, "", config.onItLabel);
        }
      }
    }

    busyAction = "";
    if (pinnedActiveId === issue.id) pinnedActiveId = null;
    if (updated.stateType === "started") {
      // Status stayed In Progress; keep this issue dismissed so sync does not re-grab it.
      dismissIssue(updated.id);
    } else {
      undismissIssue(updated.id);
    }

    issues = sortByUrgency(issues.map((x) => (x.id === issue.id ? updated : x)));
    const nextActive = pickActiveIssue(
      issues,
      activeId === issue.id ? null : activeId,
      activePickOptions(),
    );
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

    const subtitle =
      config.pauseAction === "to_todo_leave_cycle"
        ? wasInCycle
          ? `${updated.stateName || "Todo"}, left cycle`
          : updated.stateName || "Todo"
        : config.pauseAction === "leave_cycle_only"
          ? wasInCycle
            ? "Left cycle"
            : "Cleared ON IT"
          : config.pauseAction === "clear_on_it"
            ? config.onItLabel !== ""
              ? `Removed ${config.onItLabel}`
              : "Cleared ON IT"
            : updated.stateName || "Todo";

    showToast({ kind: "info", title: `Paused ${updated.identifier}`, subtitle }, 2000);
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

function menuOptions(menu: "active" | "started" | "start"): ConfirmOption[] {
  if (menu === "active") {
    return [
      { action: "done", label: "DONE", detail: "Mark Done" },
      { action: "pause", label: "PAUSE", detail: pauseActionDetail(config.pauseAction) },
      { action: "cancel", label: "BACK", detail: "Cancel" },
    ];
  }
  if (menu === "started") {
    const startDetail =
      config.startAction === "in_progress" ? "Set ON IT" : startActionDetail(config.startAction);
    return [
      { action: "start", label: "START", detail: startDetail },
      { action: "done", label: "DONE", detail: "Mark Done" },
      { action: "cancel", label: "BACK", detail: "Cancel" },
    ];
  }
  return [
    { action: "start", label: "START", detail: startActionDetail(config.startAction) },
    { action: "cancel", label: "BACK", detail: "Cancel" },
  ];
}

function askConfirm(menu: "active" | "started" | "start", issue: Issue): void {
  pendingConfirm = {
    issue,
    options: menuOptions(menu),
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

  // Any button/wheel input dismisses an active Task Done celebration cleanly.
  if (celebration !== null) {
    if (event.key === "encoder" || event.action === "short" || event.action === "long") {
      stopCelebration();
      void render();
    }
    return;
  }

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
      else if (chosen.action === "start") void startIssue(confirmed.issue);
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
    scheduleWheelBrowseRender();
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
        if (fresh.onItLabel !== config.onItLabel) onItLabels = [];
        config = {
          ...config,
          includeBacklog: fresh.includeBacklog,
          startAction: fresh.startAction,
          pauseAction: fresh.pauseAction,
          onItLabel: fresh.onItLabel,
          refreshMinutes: fresh.refreshMinutes,
          sound: fresh.sound,
          openerUrl: fresh.openerUrl,
          openerToken: fresh.openerToken,
        };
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
      askConfirm("started", focused);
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
  teamCycles = {};
  onItLabels = [];
  buckets = [];
  authError = false;
  lastError = "";
  failures = 0;

  if (config.apiKey === "") {
    workspace = "";
    issues = [];
    celebratedIds = [];
    dismissedIds = [];
    pinnedActiveId = null;
    activeId = null;
    loaded = false;
    return;
  }

  if (config.demo) {
    workspace = "demo";
    issues = demoIssues();
    celebratedIds = [];
    dismissedIds = [];
    pinnedActiveId = null;
    const grabbed = pickActiveIssue(issues, null, activePickOptions());
    activeId = grabbed ? grabbed.id : null;
    selectedIndex = 0;
    browsing = activeId === null;
    loaded = true;
    stored = {
      keyHash: "demo",
      updated: Date.now(),
      workspace,
      activeId,
      pinnedActiveId: null,
      dismissedIds: [],
      issues,
      teamStates: {},
      teamCycles: {},
      celebratedIds: [],
    };
    nextSyncAt = Date.now() + config.refreshMinutes * MIN;
    return;
  }

  stored = loadStore(config.apiKey);
  workspace = stored.workspace;
  celebratedIds = [...stored.celebratedIds];
  dismissedIds = [...stored.dismissedIds];
  pinnedActiveId = stored.pinnedActiveId;
  teamStates = { ...stored.teamStates };
  teamCycles = { ...stored.teamCycles };
  issues = sortByUrgency(stored.issues);
  const grabbed = pickActiveIssue(issues, stored.activeId, activePickOptions());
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
      stopCelebration();
      stopTitleTicker();
      if (loadMoreTimer !== null) {
        clearTimeout(loadMoreTimer);
        loadMoreTimer = null;
      }
      setTimeout(unbind, 0);
    });
  });
}

main().catch(report);
