import type { On } from 'claude-code'
import { expect, mock, test } from 'claude-code/testing'

import { fleetSvg, progressSvg, statsSvg, tokensSvg } from '../hooks/svg'
import { newAgent, treeRows } from '../hooks/core'

// ---------------------------------------------------------------- the engine beneath the mod

type Opened = { id: string; focus?: true }

/** Answers what the mod asks of Claude Code, and records what it asked for. */
const engine = (on: On, placed = true) => {
  const clock = mock.clock(on, { now: 1_000_000 })
  const seen = { opened: [] as Opened[], closed: [] as string[], toasts: [] as string[], panes: [] as string[] }
  on('turn.start', (_$, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.measure', (_$, e) => ({ changed: e.changed }))
  on('classic.TaskCreated', () => ({}))
  on('classic.TaskCompleted', () => ({}))
  on('agent.list', () => ({ value: [] }))
  on('ui.toast', (_$, e) => {
    seen.toasts.push(e.text)
    return { value: undefined }
  })
  on('ui.panes', () => ({
    value: seen.panes.map(id => ({ id, title: 'Mission Control', isShown: true, isFocused: false, isPlaced: true })),
  }))
  on('ui.open', (_$, e) => {
    seen.opened.push(e.focus ? { id: e.id, focus: true } : { id: e.id })
    if (!seen.panes.includes(e.id)) seen.panes.push(e.id)
    return { value: placed ? { isPlaced: true as const } : { isPlaced: false as const, reason: 'the terminal is 100 columns wide' } }
  })
  on('ui.close', (_$, e) => {
    seen.closed.push(e.id)
    seen.panes = seen.panes.filter(id => id !== e.id)
    return { value: undefined }
  })
  on('session.usage', () => ({
    value: {
      startedAt: 0,
      context: { window: 1_000_000, tokens: 250_000, percent: 25 },
      rateLimits: [{ kind: 'five_hour', percentUsed: 40 }],
      cost: { usd: 1.5 },
    },
  }))
  return { clock, seen }
}

const pane = (surface: 'terminal' | 'desktop', placement: 'dock' | 'inline' = 'dock', isFocused = true) => ({
  plugin: 'mission-control',
  component: 'Pane' as const,
  requestId: 'mission-control',
  surface,
  props: {
    title: 'Mission Control',
    isFocused,
    bodyColumns: 64,
    placement,
    scroll: { offset: 0, bodyRows: 60 },
    view: {},
  },
})

let spawnN = 0
const spawn = (subagentType: string, description: string, extra: { parentAgentId?: string; name?: string } = {}) => ({
  prompt: 'SECRET PROMPT TEXT that must never be drawn',
  description,
  subagentType,
  tool_use_id: `tu${++spawnN}`,
  provider: { plugin: 'engine', tier: 'core' as const },
  parentModel: 'claude-opus-5-5',
  background: true,
  fork: false,
  ...extra,
})

const usageOf = (model: string, input: number, output: number, cacheRead = 0, cacheWrite = 0) => ({
  input_tokens: input,
  output_tokens: output,
  cache_read_input_tokens: cacheRead,
  cache_creation_input_tokens: cacheWrite,
  model,
})

/** One model request of a loop, answered beneath the mod with the given usage. */
const steps = (on: On, usage: ReturnType<typeof usageOf>) => {
  on('turn.step', async function* (_$, e) {
    yield { kind: 'text' as const, index: 0, text: 'ok' }
    return { turnId: e.turnId, index: e.index, answer: 'ok', toolUses: [], stopReason: 'end_turn' as const, usage }
  })
}

type Step = { turnId: string; index: number; model: string; messageCount: number; agentId?: string }
type Stepper = { turn: { step: (e: Step) => AsyncIterator<unknown, unknown> } }

/** Reads one request's stream to its end and answers its result, as the turn's loop does. */
const runStep = async ($: Stepper, model: string, agentId?: string) => {
  const stream = $.turn.step({ turnId: 'T', index: 0, model, messageCount: 1, ...(agentId ? { agentId } : {}) })
  let step = await stream.next()
  while (step.done !== true) step = await stream.next()
  return step.value
}

type Node = { type?: string; props?: Record<string, unknown>; children?: unknown[] }

/** Every element of a drawn tree, depth first. */
const walk = (node: unknown, out: Node[] = []): Node[] => {
  if (Array.isArray(node)) {
    for (const one of node) walk(one, out)
    return out
  }
  if (typeof node !== 'object' || node === null) return out
  const element = node as Node
  out.push(element)
  for (const child of element.children ?? []) walk(child, out)
  return out
}

const svgSources = (drawn: unknown) =>
  walk(drawn)
    .filter(element => element.type === 'Svg')
    .map(element => String(element.props?.source ?? ''))

// ---------------------------------------------------------------- the pane, empty

test('a fresh session draws on the terminal and the desktop, with nothing invented', async ($, on) => {
  engine(on)
  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(pane(surface))
    expect(await ui.find({ text: /MISSION CONTROL/ })).toBeDefined()
    expect(await ui.find({ text: /IDLE/ })).toBeDefined()
    expect(await ui.find({ text: /No subagents yet/ })).toBeDefined()
    await ui.press({ key: 'tab-tasks' })
    expect(await ui.find({ text: /No tracked tasks/ })).toBeDefined()
    expect(await ui.find({ text: /%/ })).toBeUndefined() // no tasks: no percentage anywhere on the tab
    await ui.press({ key: 'tab-agents' })
    await ui.unmount()
  }
})

// ---------------------------------------------------------------- agents

test('subagents become cards with their hierarchy, model, action, run time and tokens', async ($, on) => {
  const { clock } = engine(on)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `a${++n}` }))
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  steps(on, usageOf('claude-sonnet-5-5', 1_000, 500, 20_000, 4_000))

  await $.turn.start({ text: 'fan out', turnId: 'T' })
  await $.agent.spawn(spawn('general-purpose', 'Write the parser tests'))
  await $.agent.spawn(spawn('Explore', 'Map the call sites', { parentAgentId: 'a1', name: 'scout' }))
  await runStep($, 'claude-sonnet-5-5', 'a1')
  await $.tool.call({ tool: 'Read', file_path: 'C:\\work\\secret-project\\parser.ts', agentId: 'a1' } as never)
  await clock.advance(65_000)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(pane(surface))
    expect(await ui.find({ text: /LIVE/ })).toBeDefined()
    expect(await ui.find({ key: 'card-a1' })).toBeDefined()
    expect(await ui.find({ key: 'card-a2' })).toBeDefined()
    expect(await ui.find({ text: /Sonnet 5\.5 · 1m 05s/ })).toBeDefined()
    expect(await ui.find({ text: /└/ })).toBeDefined() // a2 sits under a1

    // Collapsed by default; a press opens the details, a second press closes them.
    expect(await ui.find({ text: /model requests/ })).toBeUndefined()
    await ui.press({ key: 'card-a1' })
    expect(await ui.find({ text: 'Write the parser tests' })).toBeDefined()
    expect(await ui.find({ text: /25\.5k · in 1\.0k · out 500 · cache read 20\.0k · cache write 4\.0k/ })).toBeDefined()
    expect(await ui.find({ text: /25\.0k tokens in its latest request/ })).toBeDefined()
    expect(await ui.find({ text: /1 model requests · 1 tool calls · 0 errors/ })).toBeDefined()
    expect(await ui.find({ text: /Reading · parser\.ts/ })).toBeDefined()
    await ui.press({ key: 'card-a1' })
    expect(await ui.find({ text: /model requests/ })).toBeUndefined()
    await ui.unmount()
  }
})

test('the desktop draws the fleet as an SVG; the terminal draws no Svg at all', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-haiku-5-5', agentId: 'h1' }))
  await $.agent.spawn(spawn('Explore', 'Survey <the> "docs" & notes'))

  const desktop = await $.ui.mount(pane('desktop'))
  const sources = svgSources(await desktop.drawn())
  expect(sources.length).toBe(2) // the headline tiles and the fleet
  const fleet = sources.find(source => source.includes('MAIN SESSION')) ?? ''
  expect(fleet).toContain('Survey &lt;the&gt;')
  expect(fleet).toContain('Haiku 5.5')
  for (const source of sources) expect(source).not.toMatch(/<script|SECRET PROMPT/)
  await desktop.unmount()

  const terminal = await $.ui.mount(pane('terminal'))
  expect(svgSources(await terminal.drawn()).length).toBe(0)
  expect(await terminal.find({ text: /1 agent · 1 running/ })).toBeDefined()
  await terminal.unmount()
})

test('a finished, a stopped and a failed agent are told apart, and the filter narrows the list', async ($, on) => {
  engine(on)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `f${++n}` }))
  for (const task of ['one', 'two', 'three', 'four']) await $.agent.spawn(spawn('general-purpose', `task ${task}`))
  await $.turn.complete({ answer: 'ok', durationMs: 10, isAborted: false, turnId: 'T', agentId: 'f1', reason: 'answer' })
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: true, turnId: 'T', agentId: 'f2', reason: 'aborted' })
  await $.turn.complete({ answer: '', durationMs: 10, isAborted: false, turnId: 'T', agentId: 'f3', reason: 'error' })

  const ui = await $.ui.mount(pane('terminal'))
  expect(await ui.find({ text: /done · 0 tool calls/ })).toBeDefined()
  expect(await ui.find({ text: /stopped · 0 tool calls/ })).toBeDefined()
  expect(await ui.find({ text: /failed · 0 tool calls/ })).toBeDefined()
  expect(await ui.find({ key: 'filter-active' })).toMatchObject({ props: { label: 'Active 1' } })
  await ui.press({ key: 'filter-active' })
  expect(await ui.find({ key: 'card-f4' })).toBeDefined()
  expect(await ui.find({ key: 'card-f1' })).toBeUndefined()
  await ui.press({ key: 'filter-finished' })
  expect(await ui.find({ key: 'card-f1' })).toBeDefined()
  expect(await ui.find({ key: 'card-f4' })).toBeUndefined()
  await ui.unmount()
})

test('a denied call and a failed call are named as what they were', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'e1' }))
  on('tool.call', (_$, e) => (String(e.tool) === 'Bash' ? { deny: 'not allowed here' } : { result: {}, text: 'boom', isError: true }))
  await $.agent.spawn(spawn('general-purpose', 'Try two things'))
  await $.tool.call({ tool: 'Bash', command: 'rm -rf /', agentId: 'e1' } as never)
  await $.tool.call({ tool: 'Read', file_path: 'missing.ts', agentId: 'e1' } as never)
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'card-e1' })
  expect(await ui.find({ text: /Running shell command \(denied\)/ })).toBeDefined()
  expect(await ui.find({ text: /Reading · missing\.ts \(failed\)/ })).toBeDefined()
  expect(await ui.find({ text: /0 model requests · 2 tool calls · 2 errors/ })).toBeDefined()
  expect(JSON.stringify(await ui.drawn())).not.toMatch(/rm -rf|not allowed here|boom/)
  await ui.press({ key: 'card-e1' })
  await ui.unmount()
})

test('inline above a terminal prompt the pane is a short summary until it has the keyboard', async ($, on) => {
  engine(on)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `i${++n}` }))
  for (const task of ['one', 'two', 'three', 'four', 'five']) await $.agent.spawn(spawn('general-purpose', `task ${task}`))

  const summary = await $.ui.mount(pane('terminal', 'inline', false))
  const root = (await summary.drawn()) as { children?: unknown[] }
  expect((root.children ?? []).filter(Boolean).length <= 8).toBe(true)
  expect(await summary.find({ text: /5 agents · 5 running/ })).toBeDefined()
  expect(await summary.find({ text: /\+2 more running/ })).toBeDefined()
  expect(await summary.find({ key: 'tab-agents' })).toBeUndefined()
  await summary.unmount()

  const full = await $.ui.mount(pane('terminal', 'inline', true))
  expect(await full.find({ key: 'tab-agents' })).toBeDefined()
  expect(await full.find({ key: 'card-i5' })).toBeDefined()
  await full.unmount()

  // The desktop always draws the whole dashboard.
  const desktop = await $.ui.mount(pane('desktop', 'inline', false))
  expect(await desktop.find({ key: 'tab-agents' })).toBeDefined()
  await desktop.unmount()
})

// ---------------------------------------------------------------- privacy

test('no prompt, command, pattern or URL ever reaches the pane', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'p1' }))
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  await $.agent.spawn(spawn('general-purpose', 'Deploy the service'))
  await $.tool.call({
    tool: 'Bash',
    command: 'curl -H "Authorization: Bearer sk-live-HUNTER2" https://internal.example',
    agentId: 'p1',
  } as never)
  await $.tool.call({ tool: 'Grep', pattern: 'HUNTER2-pattern', agentId: 'p1' } as never)
  await $.tool.call({ tool: 'WebFetch', url: 'https://internal.example/HUNTER2', prompt: 'HUNTER2 prompt', agentId: 'p1' } as never)

  for (const surface of ['terminal', 'desktop'] as const) {
    const ui = await $.ui.mount(pane(surface))
    await ui.press({ key: 'card-p1' }) // details open: the fullest drawing
    for (const tab of ['tab-activity', 'tab-tasks', 'tab-tokens', 'tab-agents']) {
      await ui.press({ key: tab })
      expect(JSON.stringify(await ui.drawn())).not.toMatch(/HUNTER2|SECRET PROMPT|internal\.example/)
    }
    expect(await ui.find({ text: /Running shell command/ })).toBeDefined()
    expect(await ui.find({ text: /Searching files/ })).toBeDefined()
    expect(await ui.find({ text: /Reading a web page/ })).toBeDefined()
    await ui.press({ key: 'card-p1' })
    await ui.unmount()
  }
})

// ---------------------------------------------------------------- tasks

test('progress is counted from recorded tasks only', async ($, on) => {
  engine(on)
  let created = 0
  on('tool.call', (_$, e) => {
    if (String(e.tool) === 'TaskCreate')
      return { result: { task: { id: `t${++created}`, subject: String((e as { subject?: unknown }).subject) } }, text: 'ok' }
    if (String(e.tool) === 'TaskUpdate') return { result: { success: true, taskId: 't1', updatedFields: ['status'] }, text: 'ok' }
    return { result: {}, text: 'ok' }
  })
  for (const subject of ['Read the spec', 'Write the code', 'Run the tests', 'Ship it']) {
    await $.tool.call({ tool: 'TaskCreate', subject, description: 'x' } as never)
  }
  await $.tool.call({ tool: 'TaskUpdate', taskId: 't1', status: 'completed' } as never)
  await $.tool.call({ tool: 'TaskUpdate', taskId: 't2', status: 'in_progress' } as never)

  const terminal = await $.ui.mount(pane('terminal'))
  expect(await terminal.find({ key: 'tab-tasks' })).toMatchObject({ props: { label: 'Tasks 1/4' } })
  await terminal.press({ key: 'tab-tasks' })
  expect(await terminal.find({ text: /1\/4 · 25%/ })).toBeDefined()
  expect(await terminal.find({ text: 'Write the code' })).toBeDefined()
  await terminal.unmount()

  // The settings hook event completes another: two of four.
  await $.classic.TaskCompleted({ task_id: 't3', task_subject: 'Run the tests' })
  const desktop = await $.ui.mount(pane('desktop'))
  expect(await desktop.find({ key: 'tab-tasks' })).toMatchObject({ props: { label: 'Tasks 2/4' } })
  const progress = svgSources(await desktop.drawn()).find(source => source.includes('tasks completed')) ?? ''
  expect(progress).toContain('2 of 4 tasks completed')
  expect(progress).toContain('50%')
  await desktop.press({ key: 'tab-agents' })
  await desktop.unmount()
})

test('a TodoWrite list replaces its loop’s earlier list', async ($, on) => {
  engine(on)
  on('tool.call', () => ({ result: {}, text: 'ok' }))
  const todo = (content: string, status: string) => ({ content, status, activeForm: content })
  await $.tool.call({ tool: 'TodoWrite', todos: [todo('a', 'completed'), todo('b', 'pending'), todo('c', 'pending')] } as never)
  await $.tool.call({ tool: 'TodoWrite', todos: [todo('a', 'completed'), todo('b', 'completed')] } as never)
  const ui = await $.ui.mount(pane('terminal'))
  expect(await ui.find({ key: 'tab-tasks' })).toMatchObject({ props: { label: 'Tasks 2/2' } })
  await ui.unmount()
})

// ---------------------------------------------------------------- tokens and cost

test('tokens are summed per loop, the session cost is Claude Code’s own, and a per-loop cost is a labelled estimate', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'c1' }))
  steps(on, usageOf('claude-sonnet-5-5', 1_000_000, 100_000))
  await $.session.measure({
    context: { window: 1_000_000, tokens: 250_000, percent: 25 },
    rateLimits: [{ kind: 'five_hour', percentUsed: 40 }],
    cost: { usd: 1.5 },
    changed: ['context', 'rateLimits', 'cost'],
  })
  await $.agent.spawn(spawn('general-purpose', 'Crunch the numbers'))
  await runStep($, 'claude-sonnet-5-5', 'c1')
  await runStep($, 'claude-sonnet-5-5', 'c1')

  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'tab-tokens' })
  expect(await ui.find({ text: /\$1\.50 \(Claude Code's own figure\)/ })).toBeDefined()
  expect(await ui.find({ text: /25%.*250k of 1\.0M/ })).toBeDefined()
  expect(await ui.find({ text: /40% used/ })).toBeDefined()
  // Two requests of 1M input and 100k output on Sonnet 5.5: 2 x ($2 + $1) = $6.00.
  expect(await ui.find({ text: '~$6.00' })).toBeDefined()
  expect(await ui.find({ text: /estimates from published list prices/ })).toBeDefined()
  await ui.press({ key: 'tab-agents' })
  await ui.unmount()
})

test('a model with no list price gets no cost, never another model’s price', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'some-other-model', agentId: 'x1' }))
  steps(on, usageOf('some-other-model', 500_000, 50_000))
  await $.agent.spawn(spawn('general-purpose', 'Unknown model work'))
  await runStep($, 'some-other-model', 'x1')
  const ui = await $.ui.mount(pane('terminal'))
  await ui.press({ key: 'card-x1' })
  expect(await ui.find({ text: 'no list price for this model' })).toBeDefined()
  await ui.press({ key: 'card-x1' })
  await ui.unmount()
})

// ---------------------------------------------------------------- opening and closing

test('the first subagent opens the pane without taking the keyboard', async ($, on) => {
  const { clock, seen } = engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'o1' }))
  await $.agent.spawn(spawn('general-purpose', 'Do the thing'))
  await clock.settle()
  expect(seen.opened).toEqual([{ id: 'mission-control' }])
  // A second agent does not open a second time.
  await $.agent.spawn(spawn('general-purpose', 'Do another thing'))
  await clock.settle()
  expect(seen.opened.length).toBe(1)
})

test('with autoOpen off, subagents never open the pane', { options: { autoOpen: false } }, async ($, on) => {
  const { clock, seen } = engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'n1' }))
  await $.agent.spawn(spawn('general-purpose', 'Do the thing'))
  await clock.settle()
  expect(seen.opened).toEqual([])
})

test('where the pane cannot be seated, a toast says how to open it, once', async ($, on) => {
  const { clock, seen } = engine(on, false)
  let n = 0
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: `w${++n}` }))
  await $.agent.spawn(spawn('general-purpose', 'One'))
  await clock.settle()
  expect(seen.toasts.length).toBe(1)
  expect(seen.toasts[0]).toMatch(/\/mission-control/)
})

test('/mission-control opens, closes and reports; a closed pane is not reopened unasked', async ($, on) => {
  const { clock, seen } = engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'm1' }))
  const run = (args: string) => $.command.run({ command: 'mission-control', args } as never)

  expect(await run('')).toEqual({}) // toggle: opens, and prints nothing where the pane is drawn
  expect(seen.opened).toEqual([{ id: 'mission-control', focus: true }])
  expect(await run('')).toEqual({}) // toggle again: closes
  expect(seen.closed).toEqual(['mission-control'])

  await $.agent.spawn(spawn('general-purpose', 'After the close'))
  await clock.settle()
  expect(seen.opened.length).toBe(1) // dismissed: not reopened unasked

  expect((await run('status')).text).toMatch(/1 agent, 1 running/)
  expect((await run('web')).text).toMatch(/localhost:47821/)
  expect((await run('nonsense')).text).toMatch(/Usage/)
  expect(await run('open')).toEqual({})
  expect(seen.opened.length).toBe(2)
})

test('where no surface draws the pane, the command answers with the dashboard as text', async ($, on) => {
  engine(on, false)
  const answer = await $.command.run({ command: 'mission-control', args: 'open' } as never)
  expect(answer.text).toMatch(/Mission Control: 0 agents/)
  expect(answer.text).toMatch(/not drawn here/)
})

// ---------------------------------------------------------------- passive by construction

test('every hook passes its event on unchanged', async ($, on) => {
  engine(on)
  on('agent.spawn', () => ({ model: 'claude-sonnet-5-5', agentId: 'z1' }))
  on('tool.call', () => ({ result: { marker: 42 }, text: 'ok' }))
  const usage = usageOf('claude-opus-5-5', 10, 20)
  steps(on, usage)
  expect(await $.agent.spawn(spawn('general-purpose', 'x'))).toEqual({ model: 'claude-sonnet-5-5', agentId: 'z1' })
  expect(await $.tool.call({ tool: 'Read', file_path: 'a.ts' } as never)).toMatchObject({ result: { marker: 42 } })
  expect(await runStep($, 'claude-opus-5-5')).toMatchObject({ answer: 'ok', usage })
  expect(await $.turn.complete({ answer: 'done', durationMs: 5, isAborted: false, turnId: 'T', reason: 'answer' })).toMatchObject({
    text: '',
  })
})

// ---------------------------------------------------------------- the pictures

test('the SVG panels are well formed, escaped, script-free and within the size limit', () => {
  const card = newAgent({
    id: 'k',
    type: 'Explore',
    task: 'A <b>bold</b> & "quoted" task',
    model: 'claude-opus-5-5',
    isBackground: false,
    at: 1_000,
  })
  const child = newAgent({
    id: 'k2',
    parentId: 'k',
    type: 'general-purpose',
    task: 'child',
    model: 'claude-haiku-5-5',
    isBackground: true,
    at: 2_000,
  })
  const pictures = [
    statsSvg([{ label: 'Agents', value: '2', note: '1 running', color: '#fff' }], true),
    fleetSvg(treeRows([card, child]), 61_000, 'claude-opus-5-5'),
    progressSvg(1, 4, 25),
    tokensSvg([
      { label: 'Main <session>', tokens: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 }, cost: 0.5 },
      { label: 'x', tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 }, cost: null },
    ]),
  ]
  for (const picture of pictures) {
    expect(picture.source.startsWith('<svg xmlns="http://www.w3.org/2000/svg"')).toBe(true)
    expect(picture.source.endsWith('</svg>')).toBe(true)
    expect(picture.source.length < 131_072).toBe(true)
    expect(picture.source).not.toMatch(/<script|onload=|onclick=|href=|javascript:/i)
    expect(picture.source).not.toMatch(/NaN|undefined|Infinity/)
    expect(picture.alt.length > 0).toBe(true)
  }
  expect(pictures[1]?.source).toContain('A &lt;b&gt;bold&lt;/b&gt; &amp;')
  expect(pictures[1]?.alt).toMatch(/Nested child: running, Haiku 5\.5/)
  expect(pictures[2]?.alt).toBe('1 of 4 recorded tasks completed, 25%.')
  expect(pictures[3]?.source).toContain('Main &lt;session&gt;')
  expect(pictures[3]?.alt).toMatch(/x: 0 tokens .* no list price/)
})

test('twelve agents are drawn in full and the rest are counted, not dropped silently', () => {
  const cards = Array.from({ length: 15 }, (_, i) =>
    newAgent({ id: `n${i}`, type: 'Explore', task: `task ${i}`, model: 'claude-sonnet-5-5', isBackground: false, at: 1_000 + i }),
  )
  const picture = fleetSvg(treeRows(cards), 5_000, 'claude-opus-5-5')
  expect(picture.source).toContain('+3 more in the list below')
  expect(picture.alt).toMatch(/15 agents/)
})
