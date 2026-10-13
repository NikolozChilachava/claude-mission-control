import type { Action, AgentCard, FeedItem, Filter, MainInfo, TaskItem, TaskStatus, Tokens, UsageInfo, View } from '../types'

export const PLUGIN = 'mission-control'
export const MAX_AGENTS = 40
export const MAX_ACTIONS = 8
export const MAX_FEED = 60
export const MAX_TASKS = 100
export const ZERO_TOKENS: Tokens = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }
export const DEFAULT_MAIN: MainInfo = {
  model: '',
  isRunning: false,
  steps: 0,
  toolCount: 0,
  tokens: { ...ZERO_TOKENS },
  turnStartedAt: null,
  current: '',
}
export const DEFAULT_USAGE: UsageInfo = { contextTokens: null, contextWindow: null, contextPercent: null, costUsd: null, limits: [] }
export const DEFAULT_VIEW: View = { tab: 'agents', filter: 'all', expanded: [], isDismissed: false }

/** The four counts the API reports for one model request. */
export type ApiUsage = { input_tokens: number; output_tokens: number; cache_read_input_tokens: number; cache_creation_input_tokens: number }
const finite = (n: unknown): number => (typeof n === 'number' && Number.isFinite(n) ? n : 0)

/** Returns accumulated counts; absent usage preserves the token object. */
export function addUsage(tokens: Tokens, usage: ApiUsage | null | undefined): Tokens {
  return usage == null
    ? tokens
    : {
        input: tokens.input + finite(usage.input_tokens),
        output: tokens.output + finite(usage.output_tokens),
        cacheRead: tokens.cacheRead + finite(usage.cache_read_input_tokens),
        cacheWrite: tokens.cacheWrite + finite(usage.cache_creation_input_tokens),
      }
}
/** Returns the sum of all four counts across the list. */
export function sumTokens(list: Tokens[]): Tokens {
  return list.reduce(
    (a, t) => ({
      input: a.input + t.input,
      output: a.output + t.output,
      cacheRead: a.cacheRead + t.cacheRead,
      cacheWrite: a.cacheWrite + t.cacheWrite,
    }),
    { ...ZERO_TOKENS },
  )
}
/** Returns all input, output and cache tokens combined. */
export function totalTokens(t: Tokens): number {
  return t.input + t.output + t.cacheRead + t.cacheWrite
}
/** Returns the whole input context of this request, including cache counts. */
export function contextOf(usage: ApiUsage | null | undefined): number {
  return usage == null ? 0 : finite(usage.input_tokens) + finite(usage.cache_read_input_tokens) + finite(usage.cache_creation_input_tokens)
}
/** Returns a privacy-safe tool label, using only a basename for file tools. */
export function describeAction(tool: string, input: unknown): string {
  const files: Record<string, string> = { Read: 'Reading', Edit: 'Editing', Write: 'Writing', NotebookEdit: 'Editing notebook' }
  const verb = Object.hasOwn(files, tool) ? files[tool] : undefined
  if (verb) {
    let path = ''
    if (typeof input === 'object' && input !== null) {
      const obj = input as Record<string, unknown>
      for (const key of ['file_path', 'notebook_path', 'path']) {
        if (typeof obj[key] === 'string') {
          path = obj[key]
          break
        }
      }
    }
    const base = (path.replace(/\\/g, '/').split('/').pop() ?? '').replace(/[\u0000-\u001f\u007f-\u009f]/g, '').slice(0, 46)
    return base ? verb + ' · ' + base : verb
  }
  const labels: Record<string, string> = {
    Grep: 'Searching files',
    Glob: 'Locating files',
    Bash: 'Running shell command',
    PowerShell: 'Running shell command',
    Agent: 'Delegating work',
    Task: 'Delegating work',
    TodoWrite: 'Updating task list',
    TaskCreate: 'Creating task',
    TaskUpdate: 'Updating task',
    TaskList: 'Checking tasks',
    TaskGet: 'Checking tasks',
    WebSearch: 'Searching the web',
    WebFetch: 'Reading a web page',
    Skill: 'Loading a skill',
    ToolSearch: 'Finding tools',
  }
  const label = Object.hasOwn(labels, tool) ? labels[tool] : undefined
  if (label) return label
  const mcp = /^mcp__(.+?)__(.+)$/.exec(tool)
  return mcp ? (mcp[1] ?? '').replace(/_/g, ' ') + ' · ' + (mcp[2] ?? '').replace(/_/g, ' ') : tool.replace(/_/g, ' ') || 'Using tool'
}

export type SpawnInfo = {
  id: string
  parentId?: string | null
  name?: string
  type: string
  task: string
  model: string
  isBackground: boolean
  at: number
}
/** Returns a running card with fresh counters and clipped display text. */
export function newAgent(info: SpawnInfo): AgentCard {
  return {
    id: info.id,
    parentId: info.parentId ?? null,
    name: [info.name, info.task, info.type].map(s => clip(s, 60)).find(Boolean) || 'Subagent',
    type: clip(info.type, 40) || 'agent',
    task: clip(info.task, 120),
    model: info.model,
    isBackground: info.isBackground,
    status: 'running',
    startedAt: info.at,
    endedAt: null,
    tokens: { ...ZERO_TOKENS },
    context: 0,
    steps: 0,
    toolCount: 0,
    errorCount: 0,
    current: '',
    actions: [],
    stopReason: null,
  }
}
/** Returns cards with the id replaced or appended; evicts oldest finished cards first. */
export function upsertAgent(list: AgentCard[], card: AgentCard): AgentCard[] {
  const index = list.findIndex(c => c.id === card.id)
  const result = index < 0 ? [...list, card] : list.map((c, i) => (i === index ? card : c))
  while (result.length > MAX_AGENTS) {
    const candidates = result.some(c => c.status !== 'running') ? result.filter(c => c.status !== 'running') : result
    const oldest = candidates.reduce((a, c) => (c.startedAt < a.startedAt ? c : a), candidates[0]!)
    result.splice(result.indexOf(oldest), 1)
  }
  return result
}
/** Returns patched cards, preserving the array reference for an unknown id. */
export function patchAgent(list: AgentCard[], id: string, fn: (card: AgentCard) => AgentCard): AgentCard[] {
  return list.some(c => c.id === id) ? list.map(c => (c.id === id ? fn(c) : c)) : list
}
/** Returns a running card with one more request and its latest context and reason. */
export function applyStep(card: AgentCard, step: { model?: string; usage: ApiUsage | null; stopReason: string | null }): AgentCard {
  return {
    ...card,
    status: 'running',
    endedAt: null,
    steps: card.steps + 1,
    tokens: addUsage(card.tokens, step.usage),
    context: step.usage === null ? card.context : contextOf(step.usage),
    model: step.model || card.model,
    stopReason: step.stopReason,
  }
}
/** Returns a running card with the in-flight label, reviving finished teammates. */
export function startAction(card: AgentCard, label: string): AgentCard {
  return { ...card, status: 'running', endedAt: null, current: label }
}
/** Returns a card with completed action counters and the latest bounded history. */
export function endAction(card: AgentCard, action: Action): AgentCard {
  return {
    ...card,
    current: '',
    toolCount: card.toolCount + 1,
    errorCount: card.errorCount + Number(action.isError),
    actions: [...card.actions, action].slice(-MAX_ACTIONS),
  }
}
/** Returns a finished card; answer succeeds, aborted stops, all other reasons fail. */
export function finishAgent(card: AgentCard, reason: string, at: number): AgentCard {
  return { ...card, endedAt: at, current: '', status: reason === 'answer' ? 'done' : reason === 'aborted' ? 'stopped' : 'failed' }
}
/** Returns reconciled cards, preserving the array reference when none finish. */
export function reconcile(list: AgentCard[], live: { id: string; status: string }[], at: number): AgentCard[] {
  let changed = false
  const result = list.map(card => {
    const status = live.find(c => c.id === card.id)?.status
    if (card.status !== 'running' || !status || !['completed', 'failed', 'killed'].includes(status)) return card
    changed = true
    return finishAgent(card, status === 'completed' ? 'answer' : status === 'killed' ? 'aborted' : 'failed', at)
  })
  return changed ? result : list
}
export type TreeRow = { card: AgentCard; depth: number }
/** Returns a chronological depth-first hierarchy, visiting cycles exactly once. */
export function treeRows(list: AgentCard[]): TreeRow[] {
  const sorted = [...list].sort((a, b) => a.startedAt - b.startedAt)
  const ids = new Set(list.map(c => c.id)),
    seen = new Set<AgentCard>(),
    rows: TreeRow[] = []
  const visit = (card: AgentCard, depth: number): void => {
    if (seen.has(card)) return
    seen.add(card)
    rows.push({ card, depth })
    for (const child of sorted) if (child.parentId === card.id) visit(child, depth + 1)
  }
  for (const card of sorted) if (card.parentId === null || !ids.has(card.parentId)) visit(card, 0)
  for (const card of sorted) visit(card, 0)
  return rows
}
/** Returns all cards or those matching the active/finished filter. */
export function filterAgents(list: AgentCard[], filter: Filter): AgentCard[] {
  return list.filter(c => filter === 'all' || (filter === 'active' ? c.status === 'running' : c.status !== 'running'))
}
/** Returns the total and counts of each recorded agent status. */
export function countAgents(list: AgentCard[]): { total: number; running: number; done: number; stopped: number; failed: number } {
  const counts = { total: list.length, running: 0, done: 0, stopped: 0, failed: 0 }
  for (const card of list) counts[card.status]++
  return counts
}
/** Returns elapsed milliseconds, clamped at zero. */
export function runMs(card: AgentCard, now: number): number {
  return Math.max(0, (card.endedAt ?? now) - card.startedAt)
}

const taskStatus = (status: string | undefined): TaskStatus | undefined =>
  status === 'pending' || status === 'in_progress' || status === 'completed' ? status : undefined
/** Returns tasks with a new pending item, or a nonempty subject update for an existing id. */
export function taskCreated(tasks: TaskItem[], task: { id: string; subject: string }, agentId: string | null): TaskItem[] {
  const subject = clip(task.subject, 100)
  return (
    tasks.some(t => t.id === task.id)
      ? tasks.map(t => (t.id === task.id && subject ? { ...t, subject } : t))
      : [...tasks, { id: task.id, subject, status: 'pending' as const, agentId, source: 'task' as const }]
  ).slice(-MAX_TASKS)
}
/** Returns updated tasks; deleted removes, unknown ids are added, invalid statuses ignored. */
export function taskUpdated(tasks: TaskItem[], update: { id: string; status?: string; subject?: string }): TaskItem[] {
  if (update.status === 'deleted') return tasks.filter(t => t.id !== update.id).slice(-MAX_TASKS)
  const status = taskStatus(update.status)
  return (
    tasks.some(t => t.id === update.id)
      ? tasks.map(t =>
          t.id === update.id
            ? { ...t, status: status ?? t.status, subject: update.subject === undefined ? t.subject : clip(update.subject, 100) }
            : t,
        )
      : [
          ...tasks,
          {
            id: update.id,
            subject: clip(update.subject ?? 'Task ' + update.id, 100),
            status: status ?? 'pending',
            agentId: null,
            source: 'task' as const,
          },
        ]
  ).slice(-MAX_TASKS)
}
/** Returns tasks with this id completed, adding an unknown id when necessary. */
export function taskCompleted(tasks: TaskItem[], task: { id: string; subject?: string }): TaskItem[] {
  return taskUpdated(tasks, { ...task, status: 'completed' })
}
/** Returns tasks with only this loop's todo list replaced, retaining the newest items. */
export function todosWritten(tasks: TaskItem[], todos: { content: string; status: string }[], agentId: string | null): TaskItem[] {
  return [
    ...tasks.filter(t => t.source !== 'todo' || t.agentId !== agentId),
    ...todos.map(
      (t, i): TaskItem => ({
        id: 'todo:' + (agentId ?? 'main') + ':' + i,
        subject: clip(t.content, 100),
        status: taskStatus(t.status) ?? 'pending',
        agentId,
        source: 'todo',
      }),
    ),
  ].slice(-MAX_TASKS)
}
/** Returns recorded completion counts and rounded percent, or null for no tasks. */
export function taskProgress(tasks: TaskItem[]): { done: number; total: number; percent: number | null } {
  const done = tasks.filter(t => t.status === 'completed').length
  return { done, total: tasks.length, percent: tasks.length ? Math.round((done / tasks.length) * 100) : null }
}
/** Returns the feed with the item appended, keeping the latest entries. */
export function pushFeed(feed: FeedItem[], item: FeedItem): FeedItem[] {
  return [...feed, item].slice(-MAX_FEED)
}
/** Returns the session's reported figures, using null for missing values. */
export function usageFrom(u: {
  context: { tokens?: number; window: number; percent?: number }
  rateLimits: readonly { kind: string; percentUsed: number; resetsAt?: string }[]
  cost?: { usd: number }
}): UsageInfo {
  return {
    contextTokens: u.context.tokens ?? null,
    contextWindow: u.context.window ?? null,
    contextPercent: u.context.percent ?? null,
    costUsd: u.cost?.usd ?? null,
    limits: u.rateLimits.map(l => ({ ...l, resetsAt: l.resetsAt ?? null })),
  }
}
/** Returns normalized display text, truncating with an ellipsis within the limit. */
export function clip(text: unknown, max: number): string {
  if (typeof text !== 'string') return ''
  const clean = text.replace(/[\s\u0000-\u001f\u007f-\u009f]+/g, ' ').trim()
  const limit = Math.max(0, Math.floor(finite(max)))
  return clean.length <= limit ? clean : limit === 0 ? '' : clean.slice(0, limit - 1) + '…'
}
/** Returns compact token counts; negative or non-finite counts display zero. */
export function fmtTokens(n: number): string {
  if (!Number.isFinite(n) || n < 0) return '0'
  if (n < 1000) return String(Math.round(n))
  const unit = n < 1000000 ? 1000 : 1000000
  const value = n / unit
  return (value < 100 ? value.toFixed(1) : value.toFixed(0)) + (unit === 1000 ? 'k' : 'M')
}
/** Returns elapsed seconds, minutes or hours, using whole elapsed seconds. */
export function fmtDuration(ms: number): string {
  const s = Math.floor(Math.max(0, finite(ms)) / 1000)
  return s < 60
    ? s + 's'
    : s < 3600
      ? Math.floor(s / 60) + 'm ' + String(s % 60).padStart(2, '0') + 's'
      : Math.floor(s / 3600) + 'h ' + String(Math.floor((s % 3600) / 60)).padStart(2, '0') + 'm'
}
/** Returns relative age in whole units, with ages under five seconds shown as now. */
export function fmtAgo(ms: number): string {
  const s = Math.floor(Math.max(0, finite(ms)) / 1000)
  return s < 5
    ? 'now'
    : s < 60
      ? s + 's ago'
      : s < 3600
        ? Math.floor(s / 60) + 'm ago'
        : s < 86400
          ? Math.floor(s / 3600) + 'h ago'
          : Math.floor(s / 86400) + 'd ago'
}
/** Returns dollars with two decimals, preserving small positive costs and missing values. */
export function fmtUsd(n: number | null): string {
  return n === null ? '—' : n > 0 && n < 0.01 ? '<$0.01' : '$' + n.toFixed(2)
}
/** Returns an estimate marked as one: `~$0.42`, `<$0.01` as it is, an em dash for no estimate. */
export function approxUsd(n: number | null): string {
  const usd = fmtUsd(n)
  return n === null || usd.startsWith('<') ? usd : '~' + usd
}
/** Returns a rounded percentage, or an em dash for a missing figure. */
export function fmtPercent(n: number | null): string {
  return n === null ? '—' : Math.round(n) + '%'
}
/** Returns a Claude family/version key, ignoring deployment, date and context suffixes. */
export function modelKey(id: string): string | null {
  const modern = /(?:^|[.])claude-([a-z]+)-(\d+)(?:-(\d{1,2})(?=$|[-[@:]))?(?=$|[-[@:])/.exec(id)
  if (modern) return modern[1] + '-' + modern[2] + (modern[3] ? '-' + modern[3] : '')
  const legacy = /(?:^|[.])claude-(\d+)-(\d{1,2})-([a-z]+)(?=$|[-[@:])/.exec(id)
  return legacy ? legacy[3] + '-' + legacy[1] + '-' + legacy[2] : null
}
/** Returns a readable Claude model name, or a clipped unknown id. */
export function shortModel(id: string): string {
  const key = modelKey(id)
  if (!key) return clip(id, 24) || '—'
  const [family = '', ...version] = key.split('-')
  return family.charAt(0).toUpperCase() + family.slice(1) + ' ' + version.join('.')
}
/** Returns a fixed-width block bar with a finite fraction clamped to zero through one. */
export function bar(fraction: number, width: number): string {
  const size = Math.max(0, Math.floor(finite(width))),
    filled = Math.round(Math.min(1, Math.max(0, finite(fraction))) * size)
  return '█'.repeat(filled) + '░'.repeat(size - filled)
}
/** Returns XML-escaped text, removing invalid XML 1.0 code points. */
export function escapeXml(text: string): string {
  return text
    .replace(/[^\u0009\u000a\u000d\u0020-\ud7ff\ue000-\ufffd\u{10000}-\u{10ffff}]/gu, '')
    .replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&apos;' })[c] ?? '')
}

/** US dollars per million tokens. cacheWrite is the 5-minute write price. */
export type Price = { input: number; output: number; cacheRead: number; cacheWrite: number }
export const PRICES: Record<string, Price> = {
  'fable-5-1': { input: 10, cacheWrite: 12.5, cacheRead: 0.25, output: 50 },
  'mythos-5-1': { input: 10, cacheWrite: 12.5, cacheRead: 0.25, output: 50 },
  'fable-5': { input: 10, cacheWrite: 12.5, cacheRead: 1, output: 50 },
  'mythos-5': { input: 10, cacheWrite: 12.5, cacheRead: 1, output: 50 },
  'opus-5-5': { input: 4, cacheWrite: 5, cacheRead: 0.2, output: 20 },
  'opus-5': { input: 5, cacheWrite: 6.25, cacheRead: 0.5, output: 25 },
  'opus-4-8': { input: 5, cacheWrite: 6.25, cacheRead: 0.5, output: 25 },
  'opus-4-7': { input: 5, cacheWrite: 6.25, cacheRead: 0.5, output: 25 },
  'opus-4-6': { input: 5, cacheWrite: 6.25, cacheRead: 0.5, output: 25 },
  'opus-4-5': { input: 5, cacheWrite: 6.25, cacheRead: 0.5, output: 25 },
  'opus-4-1': { input: 15, cacheWrite: 18.75, cacheRead: 1.5, output: 75 },
  'opus-4': { input: 15, cacheWrite: 18.75, cacheRead: 1.5, output: 75 },
  'sonnet-5-5': { input: 2, cacheWrite: 2.5, cacheRead: 0.1, output: 10 },
  'sonnet-5': { input: 2, cacheWrite: 2.5, cacheRead: 0.2, output: 10 },
  'sonnet-4-6': { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 },
  'sonnet-4-5': { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 },
  'sonnet-4': { input: 3, cacheWrite: 3.75, cacheRead: 0.3, output: 15 },
  // Haiku 5.5 pricing applies to prompts up to 100,000 tokens.
  'haiku-5-5': { input: 0.1, cacheWrite: 0.125, cacheRead: 0.01, output: 0.5 },
  'haiku-4-5': { input: 1, cacheWrite: 1.25, cacheRead: 0.1, output: 5 },
  'haiku-3-5': { input: 0.8, cacheWrite: 1, cacheRead: 0.08, output: 4 },
}
/** Returns only the exact model's price, or null when it has no table entry. */
export function priceOf(model: string): Price | null {
  const key = modelKey(model)
  return key === null ? null : (PRICES[key] ?? null)
}
/** Returns estimated dollars from all four token counts, or null for an unpriced model. */
export function estimateCost(tokens: Tokens, model: string): number | null {
  const p = priceOf(model)
  return p === null
    ? null
    : (tokens.input * p.input + tokens.output * p.output + tokens.cacheRead * p.cacheRead + tokens.cacheWrite * p.cacheWrite) / 1000000
}
