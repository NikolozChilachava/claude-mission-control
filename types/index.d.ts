/**
 * Mission Control's state contract: every value the mod keeps in `$.state`.
 *
 * All of it is recorded from session events. Nothing here is predicted, and no
 * prompt text, command body or tool output is ever stored.
 */

export type Tokens = {
  input: number
  output: number
  cacheRead: number
  cacheWrite: number
}

/** running: its loop is live. done: it answered. stopped: interrupted. failed: refused or errored. */
export type AgentState = 'running' | 'done' | 'stopped' | 'failed'

/** One recorded tool call: the tool and a label that holds no command text or file contents. */
export type Action = {
  at: number
  tool: string
  label: string
  isError: boolean
}

export type AgentCard = {
  id: string
  /** The agent whose loop spawned this one; null when the main session did. */
  parentId: string | null
  /** The name the call gave it (`Agent({ name })`), else its task description. */
  name: string
  /** The agent type: `general-purpose`, `Explore`, a plugin's agent, `teammate`. */
  type: string
  /** The Agent call's own short description of the task. */
  task: string
  /** The model id the API last reported for it; the spawn's resolved model before its first step. */
  model: string
  status: AgentState
  isBackground: boolean
  startedAt: number
  endedAt: number | null
  /** Summed over every model request of its loop. */
  tokens: Tokens
  /** Its context now: the whole input of its latest request. */
  context: number
  steps: number
  toolCount: number
  errorCount: number
  /** The tool call in flight, or '' when none is. */
  current: string
  /** The latest calls, oldest first. */
  actions: Action[]
  stopReason: string | null
}

export type TaskStatus = 'pending' | 'in_progress' | 'completed'

export type TaskItem = {
  id: string
  subject: string
  status: TaskStatus
  /** The agent whose loop recorded it; null for the main session. */
  agentId: string | null
  /** `task`: the Task tools. `todo`: a TodoWrite list. */
  source: 'task' | 'todo'
}

export type FeedKind = 'tool' | 'spawn' | 'done' | 'error' | 'task'

export type FeedItem = {
  at: number
  agentId: string | null
  who: string
  label: string
  kind: FeedKind
}

export type MainInfo = {
  model: string
  isRunning: boolean
  steps: number
  toolCount: number
  tokens: Tokens
  turnStartedAt: number | null
  current: string
}

export type RateLimit = { kind: string; percentUsed: number; resetsAt: string | null }

/** Claude Code's own figures for the session; null until it has reported one. */
export type UsageInfo = {
  contextTokens: number | null
  contextWindow: number | null
  contextPercent: number | null
  costUsd: number | null
  limits: RateLimit[]
}

export type Tab = 'agents' | 'activity' | 'tasks' | 'tokens'

export type Filter = 'all' | 'active' | 'finished'

export type View = {
  tab: Tab
  filter: Filter
  /** Ids of the agent cards whose details are open. */
  expanded: string[]
  /** True once the person closed the pane, so it is not opened unasked again this session. */
  isDismissed: boolean
}

declare module 'claude-code' {
  interface PluginState {
    'mission-control': {
      agents: AgentCard[]
      tasks: TaskItem[]
      feed: FeedItem[]
      main: MainInfo
      usage: UsageInfo
      view: View
    }
  }
}
