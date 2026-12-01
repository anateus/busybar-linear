/**
 * Persists cached issues and the last active issue ID in localStorage.
 * The Linear API key itself is never stored here — only a hash so changing the
 * key starts with a fresh cache.
 */

import type { ActiveCycleInfo, Issue, WorkflowStateNode } from "./linear.ts";

const KEY = "linear.v1";

export interface StoredState {
  keyHash: string;
  updated: number;
  workspace: string;
  activeId: string | null;
  pinnedActiveId: string | null;
  dismissedIds: string[];
  issues: Issue[];
  teamStates: Record<string, WorkflowStateNode[]>;
  teamCycles: Record<string, ActiveCycleInfo | null>;
  celebratedIds: string[];
}

export function hashKey(input: string): string {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return (h >>> 0).toString(36);
}

export function loadStore(apiKey: string): StoredState {
  const keyHash = hashKey(apiKey);
  const empty: StoredState = {
    keyHash,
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
  if (typeof localStorage === "undefined") return empty;
  try {
    const raw = localStorage.getItem(KEY);
    if (raw === null) return empty;
    const parsed = JSON.parse(raw) as Partial<StoredState>;
    if (parsed.keyHash !== keyHash || !Array.isArray(parsed.issues)) return empty;
    const celebratedIds = Array.isArray(parsed.celebratedIds)
      ? parsed.celebratedIds.filter((x): x is string => typeof x === "string").slice(-24)
      : [];
    const dismissedIds = Array.isArray(parsed.dismissedIds)
      ? parsed.dismissedIds.filter((x): x is string => typeof x === "string").slice(-24)
      : [];
    return {
      keyHash,
      updated: typeof parsed.updated === "number" ? parsed.updated : 0,
      workspace: typeof parsed.workspace === "string" ? parsed.workspace : "",
      activeId: typeof parsed.activeId === "string" ? parsed.activeId : null,
      pinnedActiveId: typeof parsed.pinnedActiveId === "string" ? parsed.pinnedActiveId : null,
      dismissedIds,
      issues: parsed.issues,
      teamStates:
        parsed.teamStates !== null && typeof parsed.teamStates === "object"
          ? (parsed.teamStates as Record<string, WorkflowStateNode[]>)
          : {},
      teamCycles:
        parsed.teamCycles !== null && typeof parsed.teamCycles === "object"
          ? (parsed.teamCycles as Record<string, ActiveCycleInfo | null>)
          : {},
      celebratedIds,
    };
  } catch {
    return empty;
  }
}

export function saveStore(state: StoredState): void {
  if (typeof localStorage === "undefined") return;
  try {
    // Keep cache compact (at most 24 issues) for BUSY Bar storage/heap safety.
    const compact: StoredState = {
      keyHash: state.keyHash,
      updated: state.updated,
      workspace: state.workspace,
      activeId: state.activeId,
      pinnedActiveId: state.pinnedActiveId,
      dismissedIds: state.dismissedIds.slice(-24),
      issues: state.issues.slice(0, 24),
      teamStates: state.teamStates,
      teamCycles: state.teamCycles,
      celebratedIds: state.celebratedIds.slice(-24),
    };
    localStorage.setItem(KEY, JSON.stringify(compact));
  } catch (e) {
    console.error(`linear: could not save cache: ${String(e)}`);
  }
}
