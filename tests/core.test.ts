import { expect, test } from 'claude-code/testing'
import * as c from '../hooks/core'
import type { Action, AgentCard, FeedItem, TaskItem } from '../types'

const agent = (id = 'a', at = 10, parentId: string | null = null): AgentCard =>
  c.newAgent({ id, at, parentId, type: 'Explore', task: 'Find files', model: 'claude-opus-5-5', isBackground: false })
const usage: c.ApiUsage = { input_tokens: 10, output_tokens: 20, cache_read_input_tokens: 30, cache_creation_input_tokens: 40 }
const action: Action = { at: 20, tool: 'Read', label: 'Reading · a.ts', isError: false }
const task = (id: string): TaskItem => ({ id, subject: id, status: 'pending', agentId: null, source: 'task' })

test('constants and state defaults match the contract', () => {
  expect([c.PLUGIN, c.MAX_AGENTS, c.MAX_ACTIONS, c.MAX_FEED, c.MAX_TASKS]).toEqual(['mission-control', 40, 8, 60, 100])
  expect(c.ZERO_TOKENS).toEqual({ input: 0, output: 0, cacheRead: 0, cacheWrite: 0 })
  expect(c.DEFAULT_MAIN).toEqual({
    model: '',
    isRunning: false,
    steps: 0,
    toolCount: 0,
    tokens: c.ZERO_TOKENS,
    turnStartedAt: null,
    current: '',
  })
  expect(c.DEFAULT_USAGE).toEqual({ contextTokens: null, contextWindow: null, contextPercent: null, costUsd: null, limits: [] })
  expect(c.DEFAULT_VIEW).toEqual({ tab: 'agents', filter: 'all', expanded: [], isDismissed: false })
})

test('token arithmetic includes caches and ignores missing or non-finite usage counts', () => {
  const initial = Object.freeze({ input: 1, output: 2, cacheRead: 3, cacheWrite: 4 })
  expect(c.addUsage(initial, usage)).toEqual({ input: 11, output: 22, cacheRead: 33, cacheWrite: 44 })
  expect(c.addUsage(initial, null)).toBe(initial)
  expect(c.addUsage(initial, undefined)).toBe(initial)
  const partial = { input_tokens: NaN, output_tokens: Infinity, cache_read_input_tokens: 7 } as c.ApiUsage
  expect(c.addUsage(initial, partial)).toEqual({ ...initial, cacheRead: 10 })
  expect(c.contextOf(partial)).toBe(7)
  expect(c.contextOf(usage)).toBe(80)
  expect(c.contextOf(null)).toBe(0)
  expect(c.contextOf(undefined)).toBe(0)
  expect(c.sumTokens([initial, initial])).toEqual({ input: 2, output: 4, cacheRead: 6, cacheWrite: 8 })
  expect(c.sumTokens([])).toEqual(c.ZERO_TOKENS)
  expect(c.sumTokens([])).not.toBe(c.ZERO_TOKENS)
  expect(c.totalTokens(initial)).toBe(10)
})

test('file labels reveal only sanitized, bounded basenames', () => {
  for (const [tool, verb] of [
    ['Read', 'Reading'],
    ['Edit', 'Editing'],
    ['Write', 'Writing'],
    ['NotebookEdit', 'Editing notebook'],
  ]) {
    expect(c.describeAction(tool!, { file_path: 'C:\\secret\\dir\\a.ts', content: 'SECRET' })).toBe(verb + ' · a.ts')
    for (const input of [null, undefined, 2, 'secret', {}, { file_path: 42 }, { file_path: '/dir/' }])
      expect(c.describeAction(tool!, input)).toBe(verb)
  }
  expect(c.describeAction('NotebookEdit', { notebook_path: '/dir/book.ipynb' })).toBe('Editing notebook · book.ipynb')
  expect(c.describeAction('Read', { path: '/dir/a.ts' })).toBe('Reading · a.ts')
  expect(c.describeAction('Read', { file_path: 1, notebook_path: '/a/b' })).toBe('Reading · b')
  expect(c.describeAction('Read', { file_path: '/a/first', path: '/b/second' })).toBe('Reading · first')
  expect(c.describeAction('Read', { file_path: '/dir/a\u0000\n\u007fb' })).toBe('Reading · ab')
  expect(c.describeAction('Read', { file_path: '/dir/' + 'x'.repeat(80) })).toBe('Reading · ' + 'x'.repeat(46))
})

test('tool labels never disclose command, pattern, URL, query, prompt or contents', () => {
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
  const input = {
    command: 'echo SECRET',
    pattern: 'SECRET',
    url: 'https://SECRET.example',
    query: 'SECRET',
    prompt: 'SECRET',
    content: 'SECRET',
    file_path: '/SECRET',
  }
  for (const [tool, label] of Object.entries(labels)) {
    expect(c.describeAction(tool, input)).toBe(label)
    expect(c.describeAction(tool, input)).not.toContain('SECRET')
  }
  expect(c.describeAction('mcp__my_server__get_data', input)).toBe('my server · get data')
  expect(c.describeAction('other_tool', input)).toBe('other tool')
  expect(c.describeAction('constructor', input)).toBe('constructor')
  expect(c.describeAction('toString', input)).toBe('toString')
  expect(c.describeAction('', input)).toBe('Using tool')
})

test('new agents have fresh state, clipped names and fallback names', () => {
  expect(agent()).toEqual({
    id: 'a',
    parentId: null,
    name: 'Find files',
    type: 'Explore',
    task: 'Find files',
    model: 'claude-opus-5-5',
    isBackground: false,
    status: 'running',
    startedAt: 10,
    endedAt: null,
    tokens: c.ZERO_TOKENS,
    context: 0,
    steps: 0,
    toolCount: 0,
    errorCount: 0,
    current: '',
    actions: [],
    stopReason: null,
  })
  const info: c.SpawnInfo = {
    id: 'child',
    parentId: 'a',
    name: 'Named',
    type: 'teammate',
    task: 'x'.repeat(200),
    model: 'm',
    isBackground: true,
    at: 50,
  }
  expect(c.newAgent(info)).toMatchObject({ name: 'Named', parentId: 'a', isBackground: true, startedAt: 50 })
  expect(c.newAgent(info).task).toBe('x'.repeat(119) + '…')
  expect(c.newAgent({ ...info, name: 'n'.repeat(80), type: 't'.repeat(60) }).name.length).toBe(60)
  expect(c.newAgent({ ...info, type: 't'.repeat(60) }).type.length).toBe(40)
  expect(c.newAgent({ ...info, name: ' ', task: '', type: '' })).toMatchObject({ name: 'Subagent', type: 'agent' })
  expect(c.newAgent({ ...info, name: '', task: '', type: 'Explore' }).name).toBe('Explore')
  expect(agent().tokens).not.toBe(agent().tokens)
  expect(agent().actions).not.toBe(agent().actions)
})

test('upsert replaces in place and at the cap evicts oldest finished before running', () => {
  const list = [agent('later', 100), agent('early', 1)]
  Object.freeze(list)
  const replaced = { ...list[0]!, name: 'Replacement' }
  expect(c.upsertAgent(list, replaced)).toEqual([replaced, list[1]])
  expect(c.upsertAgent(list, replaced)).not.toBe(list)
  expect(c.upsertAgent(list, agent('new'))[2]?.id).toBe('new')
  const full = Array.from({ length: 40 }, (_, i) => agent(String(i), 100 - i))
  const done = full.map(a => (a.id === '3' || a.id === '5' ? c.finishAgent(a, 'answer', 200) : a))
  const kept = c.upsertAgent(done, agent('new', 300))
  expect(kept.length).toBe(40)
  expect(kept.some(a => a.id === '5')).toBe(false)
  expect(kept.some(a => a.id === '39')).toBe(true)
  const running = c.upsertAgent(full, agent('new', 300))
  expect(running.length).toBe(40)
  expect(running.some(a => a.id === '39')).toBe(false)
  expect(full.length).toBe(40)
})

test('patch preserves an unknown reference and changes only the selected card', () => {
  const list = [agent('a'), agent('b')]
  expect(
    c.patchAgent(list, 'missing', () => {
      throw new Error('must not call')
    }),
  ).toBe(list)
  const result = c.patchAgent(list, 'a', a => ({ ...a, current: 'Work' }))
  expect(result).not.toBe(list)
  expect(result[0]?.current).toBe('Work')
  expect(result[1]).toBe(list[1])
  expect(list[0]?.current).toBe('')
})

test('steps record usage, preserve absent context/model, and revive teammates', () => {
  const original = Object.freeze({ ...agent(), context: 99 })
  const first = c.applyStep(original, { model: 'new-model', usage, stopReason: 'tool_use' })
  expect(first).toMatchObject({
    steps: 1,
    context: 80,
    model: 'new-model',
    stopReason: 'tool_use',
    tokens: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 },
  })
  expect(c.applyStep(first, { model: '', usage: null, stopReason: null })).toMatchObject({
    steps: 2,
    context: 80,
    model: 'new-model',
    stopReason: null,
  })
  expect(c.applyStep(first, { usage: null, stopReason: null }).tokens).toBe(first.tokens)
  for (const reason of ['answer', 'aborted', 'error']) {
    const ended = c.finishAgent(first, reason, 100)
    expect(c.applyStep(ended, { usage: null, stopReason: null })).toMatchObject({ status: 'running', endedAt: null })
    expect(c.startAction(ended, 'Reading')).toMatchObject({ status: 'running', endedAt: null, current: 'Reading' })
    expect(ended.endedAt).toBe(100)
  }
  expect(original.context).toBe(99)
})

test('actions clear current, count errors, and retain the last eight entries', () => {
  const started = c.startAction(agent(), 'Reading')
  expect(started.current).toBe('Reading')
  const completed = c.endAction(started, action)
  expect(completed).toMatchObject({ current: '', toolCount: 1, errorCount: 0, actions: [action] })
  let card = completed
  for (let i = 0; i < 10; i++) card = c.endAction(card, { ...action, at: i, isError: true })
  expect(card.toolCount).toBe(11)
  expect(card.errorCount).toBe(10)
  expect(card.actions.length).toBe(8)
  expect(card.actions.map(a => a.at)).toEqual([2, 3, 4, 5, 6, 7, 8, 9])
  expect(started.actions).toEqual([])
})

test('finish and reconcile map terminal statuses without inventing missing completions', () => {
  for (const [reason, status] of [
    ['answer', 'done'],
    ['aborted', 'stopped'],
    ['refused', 'failed'],
    ['', 'failed'],
  ]) {
    expect(c.finishAgent(c.startAction(agent(), 'Work'), reason!, 80)).toMatchObject({ status, endedAt: 80, current: '' })
  }
  const list = [agent('a'), agent('b'), agent('c'), agent('absent'), c.finishAgent(agent('done'), 'answer', 15)]
  expect(c.reconcile(list, [], 50)).toBe(list)
  expect(
    c.reconcile(
      list,
      [
        { id: 'a', status: 'running' },
        { id: 'done', status: 'failed' },
      ],
      50,
    ),
  ).toBe(list)
  const result = c.reconcile(
    list,
    [
      { id: 'a', status: 'completed' },
      { id: 'b', status: 'failed' },
      { id: 'c', status: 'killed' },
    ],
    50,
  )
  expect(result.map(a => a.status)).toEqual(['done', 'failed', 'stopped', 'running', 'done'])
  expect(result.slice(0, 3).map(a => a.endedAt)).toEqual([50, 50, 50])
  expect(result[3]).toBe(list[3])
  expect(result[4]).toBe(list[4])
  expect(list[0]?.status).toBe('running')
})

test('tree rows order roots and siblings, include orphans and break cycles', () => {
  const list = [
    agent('child2', 30, 'root'),
    agent('grandchild', 40, 'child1'),
    agent('root', 10),
    agent('child1', 20, 'root'),
    agent('orphan', 5, 'missing'),
    agent('cycle2', 70, 'cycle1'),
    agent('cycle1', 60, 'cycle2'),
    agent('self', 80, 'self'),
  ]
  const order = list.map(a => a.id)
  expect(c.treeRows(list).map(r => [r.card.id, r.depth])).toEqual([
    ['orphan', 0],
    ['root', 0],
    ['child1', 1],
    ['grandchild', 2],
    ['child2', 1],
    ['cycle1', 0],
    ['cycle2', 1],
    ['self', 0],
  ])
  expect(list.map(a => a.id)).toEqual(order)
  expect(c.treeRows([])).toEqual([])
})

test('agent filters, status counts and elapsed times reflect recorded state', () => {
  const list = [
    agent('a'),
    c.finishAgent(agent('b'), 'answer', 100),
    c.finishAgent(agent('c'), 'aborted', 100),
    c.finishAgent(agent('d'), 'error', 100),
  ]
  expect(c.filterAgents(list, 'all')).toEqual(list)
  expect(c.filterAgents(list, 'active').map(a => a.id)).toEqual(['a'])
  expect(c.filterAgents(list, 'finished').map(a => a.id)).toEqual(['b', 'c', 'd'])
  expect(c.countAgents(list)).toEqual({ total: 4, running: 1, done: 1, stopped: 1, failed: 1 })
  expect(c.countAgents([])).toEqual({ total: 0, running: 0, done: 0, stopped: 0, failed: 0 })
  expect(c.runMs(list[0]!, 70)).toBe(60)
  expect(c.runMs(list[1]!, 700)).toBe(90)
  expect(c.runMs(list[0]!, 1)).toBe(0)
  expect(c.runMs({ ...list[0]!, endedAt: 0 }, 700)).toBe(0)
})

test('task creation updates only nonempty subjects and retains original ownership and status', () => {
  const created = c.taskCreated([], { id: '1', subject: '  Hello\nworld ' }, 'a')
  expect(created).toEqual([{ id: '1', subject: 'Hello world', status: 'pending', agentId: 'a', source: 'task' }])
  const completed = c.taskCompleted(created, { id: '1' })
  expect(c.taskCreated(completed, { id: '1', subject: 'New' }, 'b')[0]).toMatchObject({ subject: 'New', status: 'completed', agentId: 'a' })
  expect(c.taskCreated(created, { id: '1', subject: ' ' }, 'b')).toEqual(created)
  expect(c.taskCreated([], { id: 'x', subject: 'x'.repeat(150) }, null)[0]?.subject.length).toBe(100)
  expect(created[0]?.status).toBe('pending')
})

test('task updates handle known, unknown, invalid statuses, empty subjects and deletion', () => {
  const list = [task('1')]
  for (const status of ['pending', 'in_progress', 'completed']) expect(c.taskUpdated(list, { id: '1', status })[0]?.status).toBe(status)
  expect(c.taskUpdated(list, { id: '1', status: 'unknown', subject: '' })[0]).toMatchObject({ status: 'pending', subject: '' })
  expect(c.taskUpdated(list, { id: '1' })).toEqual(list)
  expect(c.taskUpdated(list, { id: '2', status: 'in_progress' })[1]).toEqual({
    id: '2',
    subject: 'Task 2',
    status: 'in_progress',
    agentId: null,
    source: 'task',
  })
  expect(c.taskUpdated([], { id: 'x', status: 'invalid', subject: 'x'.repeat(150) })[0]).toMatchObject({
    status: 'pending',
    subject: 'x'.repeat(99) + '…',
  })
  expect(c.taskUpdated(list, { id: '1', status: 'deleted' })).toEqual([])
  expect(c.taskUpdated(list, { id: 'unknown', status: 'deleted' })).toEqual(list)
  expect(list[0]?.subject).toBe('1')
})

test('task completion adds unknown ids with default or given subject', () => {
  expect(c.taskCompleted([], { id: '1' })).toEqual([{ ...task('1'), subject: 'Task 1', status: 'completed' }])
  expect(c.taskCompleted([], { id: '2', subject: ' Done ' })[0]).toMatchObject({ subject: 'Done', status: 'completed' })
  expect(c.taskCompleted([task('1')], { id: '1' })[0]?.subject).toBe('1')
})

test('todo writing replaces only the same loop list and normalizes subjects and statuses', () => {
  const main = c.todosWritten([task('t')], [{ content: 'Main', status: 'completed' }], null)
  const withAgent = c.todosWritten(main, [{ content: 'Old', status: 'pending' }], 'a')
  const result = c.todosWritten(
    withAgent,
    [
      { content: '  New\nwork ', status: 'in_progress' },
      { content: 'x'.repeat(150), status: 'invalid' },
    ],
    'a',
  )
  expect(result.slice(0, 2)).toEqual(main)
  expect(result.slice(2)).toEqual([
    { id: 'todo:a:0', subject: 'New work', status: 'in_progress', agentId: 'a', source: 'todo' },
    { id: 'todo:a:1', subject: 'x'.repeat(99) + '…', status: 'pending', agentId: 'a', source: 'todo' },
  ])
  expect(main[1]?.id).toBe('todo:main:0')
  expect(c.todosWritten(result, [], 'a')).toEqual(main)
  expect(c.todosWritten(result, [], null).map(t => t.id)).toEqual(['t', 'todo:a:0', 'todo:a:1'])
  expect(withAgent[2]?.subject).toBe('Old')
})

test('all task operations retain at most the newest hundred and progress never estimates', () => {
  const full = Array.from({ length: 100 }, (_, i) => task(String(i)))
  for (const result of [
    c.taskCreated(full, { id: 'new', subject: 'New' }, null),
    c.taskUpdated(full, { id: 'new' }),
    c.taskCompleted(full, { id: 'new' }),
    c.todosWritten(full, [{ content: 'New', status: 'pending' }], null),
  ]) {
    expect(result.length).toBe(100)
    expect(result[0]?.id).toBe('1')
    expect(result[99]?.subject).not.toBe('99')
  }
  expect(
    c.todosWritten(
      [],
      Array.from({ length: 105 }, (_, i) => ({ content: String(i), status: 'pending' })),
      null,
    )[0]?.id,
  ).toBe('todo:main:5')
  expect(full.length).toBe(100)
  expect(c.taskProgress([])).toEqual({ done: 0, total: 0, percent: null })
  expect(c.taskProgress([task('1'), { ...task('2'), status: 'completed' }, task('3')])).toEqual({ done: 1, total: 3, percent: 33 })
  expect(c.taskProgress([{ ...task('1'), status: 'completed' }]).percent).toBe(100)
})

test('feed appends and retains sixty newest entries without mutating its input', () => {
  const item: FeedItem = { at: 0, agentId: null, who: 'Main', label: 'Work', kind: 'tool' }
  expect(c.pushFeed([], item)).toEqual([item])
  const full = Array.from({ length: 60 }, (_, at) => ({ ...item, at }))
  const result = c.pushFeed(full, { ...item, at: 60 })
  expect(result.length).toBe(60)
  expect(result[0]?.at).toBe(1)
  expect(result[59]?.at).toBe(60)
  expect(full[0]?.at).toBe(0)
})

test('session figures preserve zeros, missing figures and independent rate limit arrays', () => {
  expect(c.usageFrom({ context: { window: 200000 }, rateLimits: [] })).toEqual({ ...c.DEFAULT_USAGE, contextWindow: 200000 })
  const limits = Object.freeze([
    { kind: 'session', percentUsed: 0 },
    { kind: 'week', percentUsed: 50, resetsAt: 'tomorrow' },
  ])
  const result = c.usageFrom({ context: { tokens: 0, window: 200000, percent: 0 }, cost: { usd: 0 }, rateLimits: limits })
  expect(result).toEqual({
    contextTokens: 0,
    contextWindow: 200000,
    contextPercent: 0,
    costUsd: 0,
    limits: [
      { kind: 'session', percentUsed: 0, resetsAt: null },
      { kind: 'week', percentUsed: 50, resetsAt: 'tomorrow' },
    ],
  })
  expect(result.limits).not.toBe(limits)
  expect(result.limits[0]).not.toBe(limits[0])
})

test('clip normalizes whitespace and controls and keeps truncation within the limit', () => {
  for (const value of [null, undefined, 42, {}]) expect(c.clip(value, 10)).toBe('')
  expect(c.clip('  hello\n\t\u0000 world  ', 30)).toBe('hello world')
  expect(c.clip('abcd', 4)).toBe('abcd')
  expect(c.clip('abcde', 4)).toBe('abc…')
  expect(c.clip('ab', 1)).toBe('…')
  expect(c.clip('ab', 0)).toBe('')
  expect(c.clip('ab', -1)).toBe('')
})

test('token formatting matches every example and rejects invalid counts', () => {
  for (const [n, label] of [
    [0, '0'],
    [987, '987'],
    [1234, '1.2k'],
    [12345, '12.3k'],
    [123456, '123k'],
    [987654, '988k'],
    [1234567, '1.2M'],
    [12345678, '12.3M'],
  ] as const)
    expect(c.fmtTokens(n)).toBe(label)
  for (const n of [-1, NaN, Infinity, -Infinity]) expect(c.fmtTokens(n)).toBe('0')
})

test('duration and relative age formatting use elapsed whole units', () => {
  for (const [ms, label] of [
    [0, '0s'],
    [42000, '42s'],
    [185000, '3m 05s'],
    [3720000, '1h 02m'],
    [59999, '59s'],
    [60000, '1m 00s'],
    [3600000, '1h 00m'],
  ] as const)
    expect(c.fmtDuration(ms)).toBe(label)
  for (const n of [-1, NaN, Infinity]) expect(c.fmtDuration(n)).toBe('0s')
  for (const [ms, label] of [
    [0, 'now'],
    [4999, 'now'],
    [5000, '5s ago'],
    [12000, '12s ago'],
    [180000, '3m ago'],
    [7200000, '2h ago'],
    [259200000, '3d ago'],
  ] as const)
    expect(c.fmtAgo(ms)).toBe(label)
  for (const n of [-1, NaN, Infinity]) expect(c.fmtAgo(n)).toBe('now')
})

test('dollars, percentages and bars display exact examples and clamped fractions', () => {
  for (const [n, label] of [
    [null, '—'],
    [0, '$0.00'],
    [0.001, '<$0.01'],
    [0.01, '$0.01'],
    [0.42, '$0.42'],
    [12.3, '$12.30'],
  ] as const)
    expect(c.fmtUsd(n)).toBe(label)
  expect(c.fmtPercent(null)).toBe('—')
  expect(c.fmtPercent(0)).toBe('0%')
  expect(c.fmtPercent(42.6)).toBe('43%')
  expect(c.bar(0.5, 5)).toBe('███░░')
  expect(c.bar(-1, 3)).toBe('░░░')
  expect(c.bar(2, 3)).toBe('███')
  for (const n of [NaN, Infinity, -Infinity]) expect(c.bar(n, 3)).toBe('░░░')
  expect(c.bar(0.5, 0)).toBe('')
})

test('XML escapes all five delimiters, keeps legal whitespace and removes invalid code points', () => {
  expect(c.escapeXml('&<>"\'')).toBe('&amp;&lt;&gt;&quot;&apos;')
  expect(c.escapeXml('a\u0000\u0001\u000b\u000c\u001fb\t\n\r')).toBe('ab\t\n\r')
  expect(c.escapeXml('ok\ud800\ufffe\udfff\uffff😀')).toBe('ok😀')
  expect(c.escapeXml('')).toBe('')
})

test('model names and keys accept all given deployment, suffix and legacy examples', () => {
  const cases = [
    ['claude-opus-5-5', 'Opus 5.5', 'opus-5-5'],
    ['claude-sonnet-4-6', 'Sonnet 4.6', 'sonnet-4-6'],
    ['claude-haiku-4-5-20251001', 'Haiku 4.5', 'haiku-4-5'],
    ['claude-fable-5-1', 'Fable 5.1', 'fable-5-1'],
    ['claude-opus-5', 'Opus 5', 'opus-5'],
    ['us.anthropic.claude-sonnet-5-5-v1:0', 'Sonnet 5.5', 'sonnet-5-5'],
    ['claude-opus-5-5[1m]', 'Opus 5.5', 'opus-5-5'],
    ['claude-opus-4-5@20251101', 'Opus 4.5', 'opus-4-5'],
    ['claude-3-5-haiku-20241022', 'Haiku 3.5', 'haiku-3-5'],
  ]
  for (const [id, name, key] of cases) {
    expect(c.shortModel(id!)).toBe(name)
    expect(c.modelKey(id!)).toBe(key)
  }
  expect(c.shortModel('')).toBe('—')
  expect(c.modelKey('')).toBe(null)
  expect(c.shortModel('unknown-model')).toBe('unknown-model')
  expect(c.shortModel('x'.repeat(30))).toBe('x'.repeat(23) + '…')
  expect(c.modelKey('not-claude-opus-5')).toBe(null)
})

test('all published prices are exact and estimates never fall back for unknown versions', () => {
  const rows: readonly (readonly [string, number, number, number, number])[] = [
    ['fable-5-1', 10, 12.5, 0.25, 50],
    ['mythos-5-1', 10, 12.5, 0.25, 50],
    ['fable-5', 10, 12.5, 1, 50],
    ['mythos-5', 10, 12.5, 1, 50],
    ['opus-5-5', 4, 5, 0.2, 20],
    ['opus-5', 5, 6.25, 0.5, 25],
    ['opus-4-8', 5, 6.25, 0.5, 25],
    ['opus-4-7', 5, 6.25, 0.5, 25],
    ['opus-4-6', 5, 6.25, 0.5, 25],
    ['opus-4-5', 5, 6.25, 0.5, 25],
    ['opus-4-1', 15, 18.75, 1.5, 75],
    ['opus-4', 15, 18.75, 1.5, 75],
    ['sonnet-5-5', 2, 2.5, 0.1, 10],
    ['sonnet-5', 2, 2.5, 0.2, 10],
    ['sonnet-4-6', 3, 3.75, 0.3, 15],
    ['sonnet-4-5', 3, 3.75, 0.3, 15],
    ['sonnet-4', 3, 3.75, 0.3, 15],
    ['haiku-5-5', 0.1, 0.125, 0.01, 0.5],
    ['haiku-4-5', 1, 1.25, 0.1, 5],
    ['haiku-3-5', 0.8, 1, 0.08, 4],
  ]
  expect(Object.keys(c.PRICES).length).toBe(rows.length)
  for (const [key, input, cacheWrite, cacheRead, output] of rows)
    expect(c.priceOf('claude-' + key)).toEqual({ input, cacheWrite, cacheRead, output })
  for (const model of ['unknown', 'claude-opus-99-1', 'claude-sonnet-4-9']) {
    expect(c.priceOf(model)).toBe(null)
    expect(c.estimateCost(c.ZERO_TOKENS, model)).toBe(null)
  }
  // Opus 5.5: $4 input + $40 output + $0.60 cache read + $20 cache write = $64.60.
  const cost = c.estimateCost({ input: 1000000, output: 2000000, cacheRead: 3000000, cacheWrite: 4000000 }, 'claude-opus-5-5')
  expect(Math.round(cost! * 100)).toBe(6460)
  expect(c.estimateCost(c.ZERO_TOKENS, 'claude-opus-5-5')).toBe(0)
})

test('approxUsd marks an estimate, and leaves a floor and a missing figure as they are', () => {
  for (const [n, label] of [
    [null, '—'],
    [0, '~$0.00'],
    [0.001, '<$0.01'],
    [0.42, '~$0.42'],
    [12.3, '~$12.30'],
  ] as const)
    expect(c.approxUsd(n)).toBe(label)
})
