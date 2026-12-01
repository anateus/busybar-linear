/**
 * Linear GraphQL API client for the BUSY Bar.
 *
 * Fetches My Issues / Assigned from most urgent to least urgent in small
 * priority-bucketed batches (1=Urgent, 2=High, 3=Medium, 4=Low, 0=No priority)
 * plus any issues already In Progress (`state.type == "started"`).
 */

export type Priority = 0 | 1 | 2 | 3 | 4;

export type WorkflowStateType =
  | "triage"
  | "backlog"
  | "unstarted"
  | "started"
  | "completed"
  | "canceled";

export interface Issue {
  readonly id: string;
  readonly identifier: string;
  readonly title: string;
  readonly priority: Priority;
  readonly stateId: string;
  readonly stateName: string;
  readonly stateType: WorkflowStateType;
  readonly teamId: string;
  readonly teamKey: string;
  readonly projectName: string;
  readonly labelName: string;
  readonly updatedAt: string;
}

export interface BucketCursor {
  readonly priority: Priority;
  hasNextPage: boolean;
  endCursor: string | null;
}

export interface WorkflowStateNode {
  readonly id: string;
  readonly name: string;
  readonly type: WorkflowStateType;
  readonly position: number;
}

export interface FetchIssuesResult {
  workspace: string;
  issues: Issue[];
  buckets: BucketCursor[];
  teamStates: Record<string, WorkflowStateNode[]>;
  error: string;
  authError: boolean;
}

export interface LoadMoreResult {
  added: Issue[];
  bucket: BucketCursor;
  error: string;
}

export interface UpdateIssueResult {
  issue: Issue | null;
  error: string;
}

export const LINEAR_ENDPOINT = "https://api.linear.app/graphql";
export const PRIORITY_ORDER: readonly Priority[] = [1, 2, 3, 4, 0];
export const INITIAL_BUCKET_LIMIT = 3;
export const STARTED_LIMIT = 5;
export const MORE_BUCKET_LIMIT = 4;

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;
const ISSUE_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]*$/;

/** Builds a Linear desktop deep link (`linear://<workspace>/issue/<identifier>`). */
export function issueDeepLink(workspace: string, identifier: string): string | null {
  const ws = workspace.trim();
  const id = identifier.trim();
  if (!SLUG_RE.test(ws) || ws.indexOf("..") >= 0 || !ISSUE_ID_RE.test(id)) return null;
  return `linear://${ws}/issue/${id}`;
}

/** Maps Linear priority (1=Urgent..4=Low, 0=None) to ascending urgency rank (0..4). */
export function urgencyRank(priority: number): number {
  return priority >= 1 && priority <= 4 ? priority - 1 : 4;
}

export function priorityLabel(priority: Priority): string {
  switch (priority) {
    case 1:
      return "Urgent";
    case 2:
      return "High";
    case 3:
      return "Medium";
    case 4:
      return "Low";
    default:
      return "None";
  }
}

export function priorityShort(priority: Priority): string {
  switch (priority) {
    case 1:
      return "URG";
    case 2:
      return "HI";
    case 3:
      return "MED";
    case 4:
      return "LOW";
    default:
      return "---";
  }
}

/**
 * Sorts issues from most urgent to least urgent.
 * Within the same priority tier, started issues come first, then most recently updated.
 */
export function sortByUrgency(issues: readonly Issue[]): Issue[] {
  return [...issues].sort((a, b) => {
    const pa = urgencyRank(a.priority);
    const pb = urgencyRank(b.priority);
    if (pa !== pb) return pa - pb;
    const sa = a.stateType === "started" ? 0 : 1;
    const sb = b.stateType === "started" ? 0 : 1;
    if (sa !== sb) return sa - sb;
    if (a.updatedAt !== b.updatedAt) return a.updatedAt > b.updatedAt ? -1 : 1;
    return a.identifier < b.identifier ? -1 : a.identifier > b.identifier ? 1 : 0;
  });
}

/** Merges issue arrays by id (later entries win) and sorts by urgency. */
export function mergeIssues(existing: readonly Issue[], incoming: readonly Issue[]): Issue[] {
  const byId: Record<string, Issue> = {};
  for (let i = 0; i < existing.length; i += 1) byId[existing[i].id] = existing[i];
  for (let i = 0; i < incoming.length; i += 1) byId[incoming[i].id] = incoming[i];
  const out: Issue[] = [];
  for (const id in byId) out.push(byId[id]);
  return sortByUrgency(out);
}

/**
 * Picks which issue is "currently being worked on":
 * - Keeps `preferredId` if it is still in a `started` state.
 * - Otherwise grabs the most urgent issue already in a `started` state.
 */
export function pickActiveIssue(issues: readonly Issue[], preferredId: string | null): Issue | null {
  const started = sortByUrgency(issues.filter((x) => x.stateType === "started"));
  if (started.length === 0) return null;
  if (preferredId !== null) {
    for (let i = 0; i < started.length; i += 1) {
      if (started[i].id === preferredId) return started[i];
    }
  }
  return started[0];
}

/**
 * Picks the highest-urgency bucket that still has unloaded pages AND whose
 * loaded tail is within `threshold` items of `selectedIndex`.
 */
export function bucketNeedingMore(
  issues: readonly Issue[],
  buckets: readonly BucketCursor[],
  selectedIndex: number,
  threshold = 1,
): BucketCursor | null {
  if (issues.length === 0) return null;
  const focused = issues[Math.min(Math.max(selectedIndex, 0), issues.length - 1)];
  const focusedRank = urgencyRank(focused.priority);
  for (let i = 0; i < PRIORITY_ORDER.length; i += 1) {
    const p = PRIORITY_ORDER[i];
    const bucket = buckets.find((b) => b.priority === p);
    if (bucket === undefined || !bucket.hasNextPage) continue;
    const rank = urgencyRank(p);
    if (rank > focusedRank + 1) continue;
    // Find the last index in `issues` belonging to this priority tier (or earlier).
    let lastIdx = -1;
    for (let k = 0; k < issues.length; k += 1) {
      if (urgencyRank(issues[k].priority) <= rank) lastIdx = k;
    }
    if (selectedIndex >= lastIdx - threshold) return bucket;
  }
  return null;
}

/** Picks the best target workflow state for a team (`unstarted` -> Todo, `started` -> In Progress, `completed` -> Done). */
export function pickWorkflowState(
  states: readonly WorkflowStateNode[],
  targetType: "unstarted" | "started" | "completed",
): WorkflowStateNode | null {
  const matching = states
    .filter((s) => s.type === targetType)
    .sort((a, b) => a.position - b.position);
  if (matching.length === 0) return null;
  const preferredNames =
    targetType === "started"
      ? ["in progress"]
      : targetType === "completed"
        ? ["done"]
        : ["todo", "to do"];
  const keyword =
    targetType === "started" ? "progress" : targetType === "completed" ? "done" : "todo";
  for (let i = 0; i < matching.length; i += 1) {
    const lower = matching[i].name.trim().toLowerCase();
    if (preferredNames.indexOf(lower) >= 0) return matching[i];
  }
  for (let i = 0; i < matching.length; i += 1) {
    if (matching[i].name.toLowerCase().indexOf(keyword) >= 0) return matching[i];
  }
  return matching[0];
}

interface RawIssueNode {
  id?: string;
  identifier?: string;
  title?: string;
  priority?: number;
  updatedAt?: string;
  state?: { id?: string; name?: string; type?: string } | null;
  team?: { id?: string; key?: string } | null;
  project?: { name?: string } | null;
  labels?: { nodes?: Array<{ name?: string }> } | null;
}

interface RawConnection {
  nodes?: RawIssueNode[];
  pageInfo?: { hasNextPage?: boolean; endCursor?: string | null };
}

function clampPriority(n: unknown): Priority {
  return n === 1 || n === 2 || n === 3 || n === 4 ? n : 0;
}

function normalizeStateType(t: unknown): WorkflowStateType {
  switch (t) {
    case "triage":
    case "backlog":
    case "unstarted":
    case "started":
    case "completed":
    case "canceled":
      return t;
    default:
      return "unstarted";
  }
}

export function parseIssueNode(raw: RawIssueNode): Issue | null {
  if (!raw || typeof raw.id !== "string" || typeof raw.identifier !== "string") return null;
  const firstLabel = raw.labels?.nodes?.[0]?.name;
  return {
    id: raw.id,
    identifier: raw.identifier,
    title: typeof raw.title === "string" ? raw.title : "",
    priority: clampPriority(raw.priority),
    stateId: raw.state?.id ?? "",
    stateName: raw.state?.name ?? "",
    stateType: normalizeStateType(raw.state?.type),
    teamId: raw.team?.id ?? "",
    teamKey: raw.team?.key ?? "",
    projectName: raw.project?.name ?? "",
    labelName: typeof firstLabel === "string" ? firstLabel : "",
    updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : "",
  };
}

const ISSUE_FIELDS = `
  id
  identifier
  title
  priority
  updatedAt
  state { id name type }
  team { id key }
  project { name }
  labels(first: 1) { nodes { name } }
`;

function excludedTypes(includeBacklog: boolean): string[] {
  return includeBacklog
    ? ["started", "completed", "canceled"]
    : ["started", "completed", "canceled", "backlog", "triage"];
}

function authHeader(apiKey: string): string {
  const trimmed = apiKey.trim();
  return /^bearer\s+/i.test(trimmed) ? trimmed : trimmed;
}

interface GraphQLResponse<T> {
  data?: T;
  errors?: Array<{ message?: string; extensions?: { code?: string } }>;
}

function isAuthError(status: number, errors?: Array<{ message?: string; extensions?: { code?: string } }>): boolean {
  if (status === 401 || status === 403) return true;
  if (!errors) return false;
  for (let i = 0; i < errors.length; i += 1) {
    const code = errors[i].extensions?.code || "";
    const msg = (errors[i].message || "").toLowerCase();
    if (code === "AUTHENTICATION_ERROR" || msg.indexOf("authentication") >= 0 || msg.indexOf("unauthorized") >= 0) {
      return true;
    }
  }
  return false;
}

async function graphql<T>(
  apiKey: string,
  query: string,
  variables: Record<string, unknown>,
  fetchImpl: typeof fetch = fetch,
): Promise<{ data: T | null; error: string; authError: boolean }> {
  let response: Response;
  try {
    response = await fetchImpl(LINEAR_ENDPOINT, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Authorization: authHeader(apiKey),
      },
      body: JSON.stringify({ query, variables }),
    });
  } catch (e) {
    const msg = e instanceof Error ? e.message : String(e);
    return { data: null, error: msg.slice(0, 48), authError: false };
  }

  let text = "";
  try {
    text = await response.text();
  } catch {
    return { data: null, error: `HTTP ${response.status}`, authError: response.status === 401 || response.status === 403 };
  }

  let parsed: GraphQLResponse<T> | null = null;
  try {
    parsed = JSON.parse(text) as GraphQLResponse<T>;
  } catch {
    return {
      data: null,
      error: response.ok ? "bad response" : `HTTP ${response.status}`,
      authError: response.status === 401 || response.status === 403,
    };
  }

  if (!response.ok || (parsed.errors && parsed.errors.length > 0)) {
    const auth = isAuthError(response.status, parsed.errors);
    const errMsg = parsed.errors?.[0]?.message || `HTTP ${response.status}`;
    return { data: null, error: auth ? "invalid API key" : errMsg.slice(0, 48), authError: auth };
  }

  return { data: parsed.data ?? null, error: "", authError: false };
}

/**
 * Fetches initial small batches:
 * - currently `started` (In Progress) issues
 * - top `INITIAL_BUCKET_LIMIT` open issues for each priority bucket (1, 2, 3, 4, 0)
 * - team workflow states (`started` / `completed`) so status mutations need only one request
 */
export async function fetchInitialIssues(
  apiKey: string,
  includeBacklog: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<FetchIssuesResult> {
  const query = `
    query BusyBarInitial($startedN: Int!, $bucketN: Int!, $excluded: [String!]!) {
      organization {
        urlKey
      }
      viewer {
        started: assignedIssues(
          first: $startedN
          orderBy: updatedAt
          filter: { state: { type: { eq: "started" } } }
        ) {
          nodes { ${ISSUE_FIELDS} }
        }
        p1: assignedIssues(first: $bucketN, orderBy: updatedAt, filter: { priority: { eq: 1 }, state: { type: { nin: $excluded } } }) {
          nodes { ${ISSUE_FIELDS} }
          pageInfo { hasNextPage endCursor }
        }
        p2: assignedIssues(first: $bucketN, orderBy: updatedAt, filter: { priority: { eq: 2 }, state: { type: { nin: $excluded } } }) {
          nodes { ${ISSUE_FIELDS} }
          pageInfo { hasNextPage endCursor }
        }
        p3: assignedIssues(first: $bucketN, orderBy: updatedAt, filter: { priority: { eq: 3 }, state: { type: { nin: $excluded } } }) {
          nodes { ${ISSUE_FIELDS} }
          pageInfo { hasNextPage endCursor }
        }
        p4: assignedIssues(first: $bucketN, orderBy: updatedAt, filter: { priority: { eq: 4 }, state: { type: { nin: $excluded } } }) {
          nodes { ${ISSUE_FIELDS} }
          pageInfo { hasNextPage endCursor }
        }
        p0: assignedIssues(first: $bucketN, orderBy: updatedAt, filter: { priority: { eq: 0 }, state: { type: { nin: $excluded } } }) {
          nodes { ${ISSUE_FIELDS} }
          pageInfo { hasNextPage endCursor }
        }
      }
      teams(first: 10) {
        nodes {
          id
          states(first: 25) {
            nodes { id name type position }
          }
        }
      }
    }
  `;

  interface RawTeamNode {
    id?: string;
    states?: { nodes?: Array<{ id?: string; name?: string; type?: string; position?: number }> };
  }

  interface InitialData {
    organization?: {
      urlKey?: string;
    };
    viewer?: {
      started?: RawConnection;
      p1?: RawConnection;
      p2?: RawConnection;
      p3?: RawConnection;
      p4?: RawConnection;
      p0?: RawConnection;
    };
    teams?: {
      nodes?: RawTeamNode[];
    };
  }

  const res = await graphql<InitialData>(
    apiKey,
    query,
    {
      startedN: STARTED_LIMIT,
      bucketN: INITIAL_BUCKET_LIMIT,
      excluded: excludedTypes(includeBacklog),
    },
    fetchImpl,
  );

  if (res.error !== "" || res.data?.viewer === undefined) {
    return {
      workspace: "",
      issues: [],
      buckets: [],
      teamStates: {},
      error: res.error !== "" ? res.error : "empty response",
      authError: res.authError,
    };
  }

  const workspace =
    typeof res.data.organization?.urlKey === "string" ? res.data.organization.urlKey.trim() : "";
  const viewer = res.data.viewer;
  const collected: Issue[] = [];
  const pushConn = (conn?: RawConnection) => {
    const nodes = conn?.nodes || [];
    for (let i = 0; i < nodes.length; i += 1) {
      const issue = parseIssueNode(nodes[i]);
      if (issue !== null) collected.push(issue);
    }
  };

  pushConn(viewer.started);
  const bucketMap: Record<Priority, RawConnection | undefined> = {
    1: viewer.p1,
    2: viewer.p2,
    3: viewer.p3,
    4: viewer.p4,
    0: viewer.p0,
  };
  const buckets: BucketCursor[] = [];
  for (let i = 0; i < PRIORITY_ORDER.length; i += 1) {
    const p = PRIORITY_ORDER[i];
    const conn = bucketMap[p];
    pushConn(conn);
    buckets.push({
      priority: p,
      hasNextPage: Boolean(conn?.pageInfo?.hasNextPage && conn?.pageInfo?.endCursor),
      endCursor: conn?.pageInfo?.endCursor ?? null,
    });
  }

  const teamStates: Record<string, WorkflowStateNode[]> = {};
  const teamNodes = res.data.teams?.nodes || [];
  for (let i = 0; i < teamNodes.length; i += 1) {
    const team = teamNodes[i];
    if (typeof team.id !== "string") continue;
    const rawStates = team.states?.nodes || [];
    const parsed: WorkflowStateNode[] = [];
    for (let k = 0; k < rawStates.length; k += 1) {
      const st = rawStates[k];
      if (typeof st.id !== "string" || typeof st.name !== "string") continue;
      const type = normalizeStateType(st.type);
      if (type !== "unstarted" && type !== "started" && type !== "completed") continue;
      parsed.push({
        id: st.id,
        name: st.name,
        type,
        position: typeof st.position === "number" ? st.position : k,
      });
    }
    if (parsed.length > 0) teamStates[team.id] = parsed;
  }

  return {
    workspace,
    issues: mergeIssues([], collected),
    buckets,
    teamStates,
    error: "",
    authError: false,
  };
}

/** Loads the next small page for a single priority bucket. */
export async function fetchMoreBucket(
  apiKey: string,
  bucket: BucketCursor,
  includeBacklog: boolean,
  fetchImpl: typeof fetch = fetch,
): Promise<LoadMoreResult> {
  if (!bucket.hasNextPage || bucket.endCursor === null) {
    return { added: [], bucket: { ...bucket, hasNextPage: false }, error: "" };
  }

  const query = `
    query BusyBarMore($n: Int!, $after: String, $priority: Float!, $excluded: [String!]!) {
      viewer {
        assignedIssues(
          first: $n
          after: $after
          orderBy: updatedAt
          filter: { priority: { eq: $priority }, state: { type: { nin: $excluded } } }
        ) {
          nodes { ${ISSUE_FIELDS} }
          pageInfo { hasNextPage endCursor }
        }
      }
    }
  `;

  interface MoreData {
    viewer?: { assignedIssues?: RawConnection };
  }

  const res = await graphql<MoreData>(
    apiKey,
    query,
    {
      n: MORE_BUCKET_LIMIT,
      after: bucket.endCursor,
      priority: bucket.priority,
      excluded: excludedTypes(includeBacklog),
    },
    fetchImpl,
  );

  if (res.error !== "" || res.data?.viewer?.assignedIssues === undefined) {
    return { added: [], bucket, error: res.error !== "" ? res.error : "empty response" };
  }

  const conn = res.data.viewer.assignedIssues;
  const added: Issue[] = [];
  const nodes = conn.nodes || [];
  for (let i = 0; i < nodes.length; i += 1) {
    const issue = parseIssueNode(nodes[i]);
    if (issue !== null) added.push(issue);
  }
  return {
    added,
    bucket: {
      priority: bucket.priority,
      hasNextPage: Boolean(conn.pageInfo?.hasNextPage && conn.pageInfo?.endCursor),
      endCursor: conn.pageInfo?.endCursor ?? null,
    },
    error: "",
  };
}

export async function fetchTeamWorkflowStates(
  apiKey: string,
  teamId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<{ states: WorkflowStateNode[]; error: string }> {
  const query = `
    query BusyBarTeamStates($teamId: String!) {
      team(id: $teamId) {
        states {
          nodes { id name type position }
        }
      }
    }
  `;

  interface StatesData {
    team?: { states?: { nodes?: Array<{ id?: string; name?: string; type?: string; position?: number }> } };
  }

  const res = await graphql<StatesData>(apiKey, query, { teamId }, fetchImpl);
  if (res.error !== "" || res.data?.team?.states?.nodes === undefined) {
    return { states: [], error: res.error !== "" ? res.error : "no team states" };
  }

  const out: WorkflowStateNode[] = [];
  const nodes = res.data.team.states.nodes;
  for (let i = 0; i < nodes.length; i += 1) {
    const n = nodes[i];
    if (typeof n.id === "string" && typeof n.name === "string") {
      out.push({
        id: n.id,
        name: n.name,
        type: normalizeStateType(n.type),
        position: typeof n.position === "number" ? n.position : i,
      });
    }
  }
  return { states: out, error: "" };
}

export async function updateIssueState(
  apiKey: string,
  issueId: string,
  stateId: string,
  fetchImpl: typeof fetch = fetch,
): Promise<UpdateIssueResult> {
  const query = `
    mutation BusyBarIssueUpdate($id: String!, $stateId: String!) {
      issueUpdate(id: $id, input: { stateId: $stateId }) {
        success
        issue { ${ISSUE_FIELDS} }
      }
    }
  `;

  interface UpdateData {
    issueUpdate?: { success?: boolean; issue?: RawIssueNode };
  }

  const res = await graphql<UpdateData>(apiKey, query, { id: issueId, stateId }, fetchImpl);
  if (res.error !== "" || !res.data?.issueUpdate?.success) {
    return { issue: null, error: res.error !== "" ? res.error : "update rejected" };
  }
  const updated = res.data.issueUpdate.issue ? parseIssueNode(res.data.issueUpdate.issue) : null;
  return { issue: updated, error: "" };
}
