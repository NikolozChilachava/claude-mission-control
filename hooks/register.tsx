import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register, RenderElement } from 'claude-code'

import type { AgentCard, AgentState, FeedItem, Filter, Tab, TaskItem, View } from '../types'
import {
  DEFAULT_MAIN,
  DEFAULT_USAGE,
  DEFAULT_VIEW,
  addUsage,
  applyStep,
  approxUsd,
  bar,
  clip,
  countAgents,
  describeAction,
  endAction,
  estimateCost,
  filterAgents,
  finishAgent,
  fmtAgo,
  fmtDuration,
  fmtPercent,
  fmtTokens,
  fmtUsd,
  newAgent,
  patchAgent,
  pushFeed,
  reconcile,
  runMs,
  shortModel,
  startAction,
  sumTokens,
  taskCompleted,
  taskCreated,
  taskProgress,
  taskUpdated,
  todosWritten,
  totalTokens,
  treeRows,
  upsertAgent,
  usageFrom,
} from './core'
import { fleetSvg, progressSvg, statsSvg, tokensSvg, PALETTE } from './svg'
import type { Picture } from './svg'

const PANE = 'mission-control'
const TITLE = 'Mission Control'
const WEB_URL = 'http://localhost:47821'

const agents = atom({ plugin: 'mission-control', key: 'agents' } as const, [])
const tasks = atom({ plugin: 'mission-control', key: 'tasks' } as const, [])
const feed = atom({ plugin: 'mission-control', key: 'feed' } as const, [])
const main = atom({ plugin: 'mission-control', key: 'main' } as const, DEFAULT_MAIN)
const usage = atom({ plugin: 'mission-control', key: 'usage' } as const, DEFAULT_USAGE)
const view = atom({ plugin: 'mission-control', key: 'view' } as const, DEFAULT_VIEW)

// Module variables are lost on a reload, and so are the timers they point at.
let ticker: { cancel: () => void } | null = null
let hasHinted = false

const MARK: Record<AgentState, { glyph: string; color: string; word: string }> = {
  running: { glyph: '●', color: 'success', word: 'running' },
  done: { glyph: '✓', color: 'suggestion', word: 'done' },
  stopped: { glyph: '■', color: 'warning', word: 'stopped' },
  failed: { glyph: '✗', color: 'error', word: 'failed' },
}

const TASK_MARK: Record<TaskItem['status'], { glyph: string; color: string }> = {
  completed: { glyph: '✓', color: 'success' },
  in_progress: { glyph: '◐', color: 'warning' },
  pending: { glyph: '·', color: 'inactive' },
}

const FEED_COLOR: Record<FeedItem['kind'], string> = {
  tool: 'text',
  spawn: 'suggestion',
  done: 'success',
  error: 'error',
  task: 'warning',
}

function record(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {}
}

function toggled(v: View, id: string): View {
  const expanded = v.expanded.includes(id) ? v.expanded.filter(one => one !== id) : [...v.expanded, id].slice(-12)
  return { ...v, expanded }
}

function whoIs(list: AgentCard[], id: string | undefined): string {
  if (!id) return 'Main session'
  return list.find(card => card.id === id)?.name ?? 'Subagent'
}

/** Redraws once a second while anything is running, so run times tick; stops itself when all is quiet. */
function keepTicking($: EngineInterface) {
  if (ticker) return
  ticker = $.clock.every(1000, async () => {
    const [list, info] = await Promise.all([read($, agents), read($, main)])
    if (!info.isRunning && !list.some(card => card.status === 'running')) {
      ticker?.cancel()
      ticker = null
    }
    $.ui.invalidate('ui.render')
  })
}

/** Claude Code's own session figures: context, cost and plan limits. A host without them is left as it was. */
async function refreshUsage($: EngineInterface) {
  try {
    const u = await $.session.usage()
    await update($, usage, () => usageFrom(u))
  } catch {
    // No session bound yet, or a host that keeps no figures.
  }
}

/** Settles cards whose loop ended without a `turn.complete` this module saw (a reload, a stopped agent). */
async function reconcileAgents($: EngineInterface) {
  try {
    const [list, live, now] = await Promise.all([read($, agents), $.agent.list(), $.clock.now()])
    const next = reconcile(list, live, now)
    if (next !== list) await update($, agents, () => next)
  } catch {
    // The list is a cross-check only.
  }
}

async function isOpen($: EngineInterface): Promise<boolean> {
  try {
    return (await $.ui.panes()).some(pane => pane.id === PANE)
  } catch {
    return false
  }
}

/** Opens the pane without being asked, never taking the keyboard, and never again once the person closed it. */
async function openUnasked($: EngineInterface) {
  try {
    if ((await read($, view)).isDismissed || (await isOpen($))) return
    const opened = await $.ui.open({ id: PANE, title: TITLE })
    if (!opened.isPlaced && !hasHinted) {
      hasHinted = true
      $.ui.toast('Subagents are running. /mission-control opens the dashboard.')
    }
  } catch {
    // A surface that places no panes.
  }
}

async function summary($: EngineInterface): Promise<string> {
  const [list, taskList, info] = await Promise.all([read($, agents), read($, tasks), read($, main)])
  const counts = countAgents(list)
  const progress = taskProgress(taskList)
  const all = totalTokens(sumTokens([info.tokens, ...list.map(card => card.tokens)]))
  const taskPart = progress.percent === null ? 'no tracked tasks' : `${progress.done}/${progress.total} tasks (${progress.percent}%)`
  const lines = list
    .slice(-8)
    .map(card => `- ${card.name}: ${MARK[card.status].word}, ${shortModel(card.model)}, ${fmtTokens(totalTokens(card.tokens))} tokens`)
  return [
    `Mission Control: ${counts.total} agent${counts.total === 1 ? '' : 's'}, ${counts.running} running, ${fmtTokens(all)} tokens recorded, ${taskPart}.`,
    ...lines,
  ].join('\n')
}

/** The task tools' own records: what was created, updated or listed, never a guess. */
async function noteTasks($: EngineInterface, tool: string, input: Record<string, unknown>, result: unknown, agentId: string | null) {
  if (tool === 'TaskCreate') {
    const task = record(record(result).task)
    if (typeof task.id === 'string') {
      const created = { id: task.id, subject: typeof task.subject === 'string' ? task.subject : String(input.subject ?? '') }
      await update($, tasks, list => taskCreated(list, created, agentId))
    }
  } else if (tool === 'TaskUpdate') {
    if (typeof input.taskId === 'string' && record(result).success !== false) {
      const change = {
        id: input.taskId,
        ...(typeof input.status === 'string' ? { status: input.status } : {}),
        ...(typeof input.subject === 'string' ? { subject: input.subject } : {}),
      }
      await update($, tasks, list => taskUpdated(list, change))
    }
  } else if (tool === 'TodoWrite' && Array.isArray(input.todos)) {
    const todos = input.todos
      .map(one => record(one))
      .map(one => ({ content: String(one.content ?? ''), status: String(one.status ?? 'pending') }))
    await update($, tasks, list => todosWritten(list, todos, agentId))
  }
}

export const register: Register = (on, options) => {
  const autoOpen = options.autoOpen !== false

  on('session.start', async ($, e, next) => {
    await refreshUsage($)
    await reconcileAgents($)
    try {
      const [list, info] = await Promise.all([read($, agents), read($, main)])
      if (info.isRunning || list.some(card => card.status === 'running')) keepTicking($)
      if (info.model === '') {
        const model = await $.session.model()
        await update($, main, m => ({ ...m, model }))
      }
    } catch {
      // The first model request names the model.
    }
    try {
      await $.command.register({
        name: 'mission-control',
        description: 'Mission Control: open or close the live subagent dashboard',
        argumentHint: '[open|close|status|reset|web]',
        immediate: true,
      })
    } catch {
      // The name is taken: the pane still opens when subagents start.
    }
    return next(e)
  })

  on('command.run', { command: 'mission-control' }, async ($, e) => {
    const verb = e.args.trim().split(/\s+/)[0]?.toLowerCase() || 'toggle'
    if (verb === 'status') return { text: await summary($) }
    if (verb === 'web') {
      return {
        text: `The web dashboard is this plugin's local server: run START-WINDOWS.bat (or "py -3 server.py") in ${$.plugin.root}, then open ${WEB_URL}.`,
      }
    }
    if (verb === 'reset') {
      await update($, agents, list => list.filter(card => card.status === 'running'))
      await update($, feed, () => [])
      await update($, tasks, () => [])
      return { text: 'Mission Control cleared its finished agents, activity and tasks.' }
    }
    if (verb === 'close' || (verb === 'toggle' && (await isOpen($)))) {
      await update($, view, v => ({ ...v, isDismissed: true }))
      await $.ui.close({ id: PANE })
      return {}
    }
    if (verb !== 'open' && verb !== 'toggle') return { text: 'Usage: /mission-control [open|close|status|reset|web]' }
    await update($, view, v => ({ ...v, isDismissed: false }))
    await refreshUsage($)
    const opened = await $.ui.open({ id: PANE, title: TITLE, focus: true })
    // Where a surface draws the pane, the command prints nothing; elsewhere its text is the dashboard.
    return opened.isPlaced ? {} : { text: `${await summary($)}\nThe pane is not drawn here: ${opened.reason}` }
  })

  // The person closing the pane is respected: it is not opened unasked again this session.
  on('ui.close', { id: PANE }, async ($, e, next) => {
    if (e.origin.kind === 'person') await update($, view, v => ({ ...v, isDismissed: true }))
    return next(e)
  }).catch(($, e, next) => next(e))

  on('turn.start', async ($, e, next) => {
    const started = await next(e)
    try {
      const now = await $.clock.now()
      await update($, main, m => ({ ...m, isRunning: true, turnStartedAt: now, current: '' }))
      keepTicking($)
    } catch {
      // Watching only.
    }
    return started
  })

  on('turn.step', async function* ($, e, next) {
    const result = yield* next(e)
    try {
      const step = { model: result.usage?.model ?? e.model, usage: result.usage, stopReason: result.stopReason }
      const id = e.agentId
      if (id) {
        const list = await read($, agents)
        if (list.some(card => card.id === id)) await update($, agents, cards => patchAgent(cards, id, card => applyStep(card, step)))
      } else {
        await update($, main, m => ({ ...m, model: step.model, steps: m.steps + 1, tokens: addUsage(m.tokens, step.usage) }))
      }
    } catch {
      // Watching only: the response is passed on as it came.
    }
    return result
  })

  on('agent.spawn', async ($, e, next) => {
    const started = await next(e)
    if (started.deny !== undefined || !started.agentId) return started
    try {
      const now = await $.clock.now()
      const card = newAgent({
        id: started.agentId,
        parentId: e.parentAgentId ?? null,
        ...(e.name ? { name: e.name } : {}),
        type: e.subagentType,
        task: e.description,
        model: started.model,
        isBackground: e.background,
        at: now,
      })
      await update($, agents, list => upsertAgent(list, card))
      await update($, feed, list =>
        pushFeed(list, { at: now, agentId: card.id, who: card.name, label: `Started · ${card.type}`, kind: 'spawn' }),
      )
      keepTicking($)
      if (autoOpen) await openUnasked($)
    } catch {
      // Watching only: the spawn stands as the engine made it.
    }
    return started
  })

  on('tool.call', async ($, e, next) => {
    const tool = String(e.tool)
    const id = e.agentId
    const label = describeAction(tool, e)
    // A loop with no card (a workflow agent, a compaction fork) is left out rather than guessed at.
    let isCarded = false
    try {
      isCarded = id !== undefined && (await read($, agents)).some(card => card.id === id)
      if (id && isCarded) await update($, agents, list => patchAgent(list, id, card => startAction(card, label)))
      else if (!id) await update($, main, m => ({ ...m, current: label }))
    } catch {
      // Watching only.
    }
    const ran = await next(e)
    try {
      const [now, list] = await Promise.all([$.clock.now(), read($, agents)])
      const isError = ran.deny !== undefined || ran.isError === true
      const outcome = ran.deny !== undefined ? `${label} (denied)` : isError ? `${label} (failed)` : label
      const action = { at: now, tool, label: outcome, isError }
      if (id && isCarded) await update($, agents, cards => patchAgent(cards, id, card => endAction(card, action)))
      else if (!id) await update($, main, m => ({ ...m, current: '', toolCount: m.toolCount + 1 }))
      await update($, feed, items =>
        pushFeed(items, { at: now, agentId: id ?? null, who: whoIs(list, id), label: outcome, kind: isError ? 'error' : 'tool' }),
      )
      if (!isError) await noteTasks($, tool, record(e), ran.result, id ?? null)
    } catch {
      // Watching only: the result is passed on as it came.
    }
    return ran
  })

  on('classic.TaskCreated', async ($, e, next) => {
    try {
      const created = { id: e.task_id, subject: e.task_subject }
      await update($, tasks, list => taskCreated(list, created, e.agent_id ?? null))
    } catch {
      // Watching only.
    }
    return next(e)
  })

  on('classic.TaskCompleted', async ($, e, next) => {
    try {
      const completed = { id: e.task_id, subject: e.task_subject }
      const [now, list] = await Promise.all([$.clock.now(), read($, agents)])
      await update($, tasks, items => taskCompleted(items, completed))
      await update($, feed, items =>
        pushFeed(items, {
          at: now,
          agentId: e.agent_id ?? null,
          who: whoIs(list, e.agent_id),
          label: `Completed task · ${clip(e.task_subject, 60)}`,
          kind: 'task',
        }),
      )
    } catch {
      // Watching only.
    }
    return next(e)
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    try {
      const now = await $.clock.now()
      const id = e.agentId
      if (id) {
        const card = (await read($, agents)).find(one => one.id === id)
        if (card) {
          const finished = finishAgent(card, e.reason, now)
          await update($, agents, list => patchAgent(list, id, one => finishAgent(one, e.reason, now)))
          await update($, feed, list =>
            pushFeed(list, {
              at: now,
              agentId: id,
              who: card.name,
              label: `${finished.status === 'done' ? 'Finished' : finished.status === 'stopped' ? 'Stopped' : 'Failed'} after ${fmtDuration(runMs(finished, now))}`,
              kind: finished.status === 'done' ? 'done' : 'error',
            }),
          )
        }
      } else {
        await update($, main, m => ({ ...m, isRunning: false, turnStartedAt: null, current: '' }))
        await refreshUsage($)
        await reconcileAgents($)
      }
    } catch {
      // Watching only.
    }
    return done
  })

  on('session.measure', async ($, e, next) => {
    try {
      await update($, usage, () => usageFrom(e))
    } catch {
      // Watching only.
    }
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const { Box, Text, Button, Link } = $.ui.resolve(e)
    const [list, taskList, feedList, info, use, v, now] = await Promise.all([
      read($, agents),
      read($, tasks),
      read($, feed),
      read($, main),
      read($, usage),
      read($, view),
      $.clock.now(),
    ])

    const counts = countAgents(list)
    const progress = taskProgress(taskList)
    const everyone = sumTokens([info.tokens, ...list.map(card => card.tokens)])
    const isLive = info.isRunning || counts.running > 0
    const width = Math.max(28, e.props.bodyColumns)
    const nameRoom = Math.max(12, Math.min(44, width - 24))

    // Only a surface with an Svg element draws the pictures; the terminal draws the same facts as text.
    let picture: ((p: Picture) => RenderElement) | null = null
    if (e.surface !== 'terminal') {
      const { Svg } = $.ui.resolve(e)
      picture = p => <Svg source={p.source} alt={p.alt} />
    }

    const header = (
      <Box flexDirection="row" columnGap={1}>
        <Text bold color="claude">
          ◆ MISSION CONTROL
        </Text>
        <Text color={isLive ? 'success' : 'inactive'}>{isLive ? '● LIVE' : '○ IDLE'}</Text>
        <Text dimColor wrap="truncate-end">
          {shortModel(info.model)}
          {info.isRunning && info.turnStartedAt !== null ? ` · turn ${fmtDuration(now - info.turnStartedAt)}` : ''}
        </Text>
      </Box>
    )

    const statLine = (
      <Text wrap="wrap">
        {counts.total} agent{counts.total === 1 ? '' : 's'} · {counts.running} running · {fmtTokens(totalTokens(everyone))} tokens · session{' '}
        {fmtUsd(use.costUsd)} · context {fmtPercent(use.contextPercent)}
      </Text>
    )

    // Seated inline above a terminal prompt the pane is a summary, so it never crowds the transcript;
    // it is the whole dashboard once the person gives it the keyboard.
    if (e.surface === 'terminal' && e.props.placement === 'inline' && !e.props.isFocused) {
      const running = list.filter(card => card.status === 'running')
      return (
        <Box flexDirection="column">
          {header}
          {statLine}
          {running.slice(0, 3).map(card => (
            <Text wrap="truncate-end">
              <Text color="success">● </Text>
              {clip(card.name, nameRoom)}{' '}
              <Text dimColor>
                {card.current || 'waiting on the model'} · {fmtDuration(runMs(card, now))}
              </Text>
            </Text>
          ))}
          {running.length > 3 && <Text dimColor>+{running.length - 3} more running</Text>}
          {progress.percent !== null && (
            <Text>
              {bar(progress.done / progress.total, 16)} {progress.done}/{progress.total} tasks
            </Text>
          )}
          <Text dimColor>ctrl+x tab for the full dashboard</Text>
        </Box>
      )
    }

    const tab = (id: Tab, label: string, hotkey: string) => (
      <Button
        key={`tab-${id}`}
        label={label}
        hotkey={hotkey}
        plain
        dimColor={v.tab !== id}
        onPress={() => update($, view, x => ({ ...x, tab: id }))}
      />
    )
    const tabs = (
      <Box flexDirection="row" columnGap={2} flexWrap="wrap">
        {tab('agents', `Agents ${counts.total}`, '1')}
        {tab('activity', 'Activity', '2')}
        {tab('tasks', progress.percent === null ? 'Tasks' : `Tasks ${progress.done}/${progress.total}`, '3')}
        {tab('tokens', 'Tokens', '4')}
      </Box>
    )

    const field = (label: string, value: string) => (
      <Box flexDirection="row" columnGap={1}>
        <Text dimColor>{label}</Text>
        <Text wrap="wrap">{value}</Text>
      </Box>
    )

    const details = (card: AgentCard, indent: number) => {
      const cost = estimateCost(card.tokens, card.model)
      const parent = card.parentId ? list.find(one => one.id === card.parentId)?.name : undefined
      const own = taskList.filter(task => task.agentId === card.id)
      const ownDone = own.filter(task => task.status === 'completed').length
      const t = card.tokens
      return (
        <Box flexDirection="column" marginLeft={indent} paddingX={1} borderStyle="round" borderColor="subtle">
          <Text wrap="wrap">{card.task || card.name}</Text>
          <Text dimColor wrap="wrap">
            {card.type}
            {parent ? ` · started by ${parent}` : ' · started by the main session'}
            {card.isBackground ? ' · background' : ''}
          </Text>
          {field('Model', card.model ? `${shortModel(card.model)} (${card.model})` : 'not reported yet')}
          {field('Run time', `${fmtDuration(runMs(card, now))}${card.endedAt === null ? '' : ` · ended ${fmtAgo(now - card.endedAt)}`}`)}
          {field('Now', card.status === 'running' ? card.current || 'waiting on the model' : MARK[card.status].word)}
          {field(
            'Tokens',
            `${fmtTokens(totalTokens(t))} · in ${fmtTokens(t.input)} · out ${fmtTokens(t.output)} · cache read ${fmtTokens(t.cacheRead)} · cache write ${fmtTokens(t.cacheWrite)}`,
          )}
          {field('Context', card.steps === 0 ? 'no request yet' : `${fmtTokens(card.context)} tokens in its latest request`)}
          {field('Est. cost', cost === null ? 'no list price for this model' : `${approxUsd(cost)} at list prices`)}
          {field('Work', `${card.steps} model requests · ${card.toolCount} tool calls · ${card.errorCount} errors`)}
          {own.length > 0 && field('Tasks', `${bar(ownDone / own.length, 10)} ${ownDone}/${own.length} completed`)}
          <Text bold>Timeline</Text>
          {card.actions.length === 0 && <Text dimColor>No tool calls recorded yet.</Text>}
          {card.actions
            .slice()
            .reverse()
            .map(action => (
              <Box flexDirection="row" columnGap={1}>
                <Text dimColor>{fmtAgo(now - action.at)}</Text>
                <Text color={action.isError ? 'error' : 'text'} wrap="truncate-end">
                  {action.label}
                </Text>
              </Box>
            ))}
        </Box>
      )
    }

    const filter = (id: Filter, label: string, hotkey: string) => (
      <Button
        key={`filter-${id}`}
        label={label}
        hotkey={hotkey}
        plain
        dimColor={v.filter !== id}
        onPress={() => update($, view, x => ({ ...x, filter: id }))}
      />
    )

    const agentsTab = () => {
      const rows = treeRows(filterAgents(list, v.filter))
      return (
        <Box flexDirection="column" rowGap={0}>
          {picture && list.length > 0 && picture(fleetSvg(treeRows(list), now, info.model))}
          <Box flexDirection="row" columnGap={2}>
            {filter('all', `All ${counts.total}`, 'a')}
            {filter('active', `Active ${counts.running}`, 'r')}
            {filter('finished', `Finished ${counts.total - counts.running}`, 'f')}
          </Box>
          {list.length === 0 && (
            <Text dimColor wrap="wrap">
              No subagents yet. Claude starts them when it delegates work, and each one appears here as it starts.
            </Text>
          )}
          {list.length > 0 && rows.length === 0 && <Text dimColor>No agents match this filter.</Text>}
          {rows.map(({ card, depth }) => {
            const mark = MARK[card.status]
            const indent = Math.min(depth, 4) * 2
            const opened = v.expanded.includes(card.id)
            return (
              <Box flexDirection="column">
                <Box flexDirection="row" columnGap={1}>
                  <Text color={mark.color}>
                    {' '.repeat(indent)}
                    {depth > 0 ? '└ ' : ''}
                    {mark.glyph}
                  </Text>
                  <Button
                    key={`card-${card.id}`}
                    label={`${opened ? '▾' : '▸'} ${clip(card.name, nameRoom)}`}
                    plain
                    onPress={() => update($, view, x => toggled(x, card.id))}
                  />
                  <Text dimColor wrap="truncate-end">
                    {shortModel(card.model)} · {fmtDuration(runMs(card, now))}
                  </Text>
                </Box>
                <Text dimColor wrap="truncate-end">
                  {' '.repeat(indent + 4)}
                  {card.status === 'running'
                    ? card.current || 'waiting on the model'
                    : `${mark.word} · ${card.toolCount} tool calls · ${fmtTokens(totalTokens(card.tokens))} tokens`}
                </Text>
                {opened && details(card, indent + 2)}
              </Box>
            )
          })}
        </Box>
      )
    }

    const activityTab = () => (
      <Box flexDirection="column">
        {feedList.length === 0 && <Text dimColor>No activity recorded yet.</Text>}
        {feedList
          .slice(-30)
          .reverse()
          .map(item => (
            <Box flexDirection="row" columnGap={1}>
              <Text dimColor>{fmtAgo(now - item.at)}</Text>
              <Text color={FEED_COLOR[item.kind]}>{clip(item.who, 22)}</Text>
              <Text dimColor={item.kind === 'tool'} wrap="truncate-end">
                {item.label}
              </Text>
            </Box>
          ))}
      </Box>
    )

    const tasksTab = () => (
      <Box flexDirection="column">
        {progress.percent === null && (
          <Text dimColor wrap="wrap">
            No tracked tasks. Progress appears when Claude keeps a task list, and it is counted from completed tasks only, never estimated.
          </Text>
        )}
        {progress.percent !== null &&
          (picture ? (
            picture(progressSvg(progress.done, progress.total, progress.percent))
          ) : (
            <Text>
              <Text color="success">{bar(progress.done / progress.total, Math.min(30, width - 22))}</Text> {progress.done}/{progress.total}{' '}
              · {progress.percent}%
            </Text>
          ))}
        {taskList.map(task => {
          const mark = TASK_MARK[task.status]
          return (
            <Box flexDirection="row" columnGap={1}>
              <Text color={mark.color}>{mark.glyph}</Text>
              <Text dimColor={task.status === 'completed'} strikethrough={task.status === 'completed'} wrap="wrap">
                {task.subject}
              </Text>
              {task.agentId !== null && <Text dimColor>{clip(whoIs(list, task.agentId), 20)}</Text>}
            </Box>
          )
        })}
      </Box>
    )

    const tokensTab = () => {
      const rows = [
        { label: 'Main session', tokens: info.tokens, cost: estimateCost(info.tokens, info.model) },
        ...list.map(card => ({ label: card.name, tokens: card.tokens, cost: estimateCost(card.tokens, card.model) })),
      ]
      const priced = rows.filter(row => row.cost !== null)
      const estimate = priced.reduce((sum, row) => sum + (row.cost ?? 0), 0)
      return (
        <Box flexDirection="column">
          {field(
            'Context',
            use.contextPercent === null
              ? 'not reported yet'
              : `${bar(use.contextPercent / 100, 16)} ${fmtPercent(use.contextPercent)}${
                  use.contextTokens !== null && use.contextWindow !== null
                    ? ` · ${fmtTokens(use.contextTokens)} of ${fmtTokens(use.contextWindow)}`
                    : ''
                }`,
          )}
          {field('Session cost', use.costUsd === null ? 'not reported by this host' : `${fmtUsd(use.costUsd)} (Claude Code's own figure)`)}
          {use.limits.map(limit =>
            field(limit.kind.replace(/_/g, ' '), `${bar(limit.percentUsed / 100, 16)} ${fmtPercent(limit.percentUsed)} used`),
          )}
          {picture ? (
            picture(tokensSvg(rows))
          ) : (
            <Box flexDirection="column">
              {rows.map(row => (
                <Box flexDirection="row" columnGap={1}>
                  <Text wrap="truncate-end">{clip(row.label, Math.max(10, width - 28))}</Text>
                  <Text bold>{fmtTokens(totalTokens(row.tokens))}</Text>
                  <Text dimColor>{approxUsd(row.cost)}</Text>
                </Box>
              ))}
            </Box>
          )}
          <Text dimColor wrap="wrap">
            {priced.length === 0 ? 'No estimate yet.' : `Estimated ${fmtUsd(estimate)} across ${priced.length} of ${rows.length} loops.`}{' '}
            Per-loop costs are estimates from published list prices and recorded token counts, not a bill.
          </Text>
        </Box>
      )
    }

    const stats = picture
      ? picture(
          statsSvg(
            [
              { label: 'Agents', value: String(counts.total), note: `${counts.running} running`, color: PALETTE.violet },
              {
                label: 'Tasks',
                value: progress.percent === null ? '—' : `${progress.percent}%`,
                note: progress.percent === null ? 'none tracked' : `${progress.done} of ${progress.total} done`,
                color: PALETTE.mint,
              },
              { label: 'Tokens', value: fmtTokens(totalTokens(everyone)), note: 'all loops, recorded', color: PALETTE.blue },
              {
                label: 'Session cost',
                value: fmtUsd(use.costUsd),
                note: `context ${fmtPercent(use.contextPercent)}`,
                color: PALETTE.orange,
              },
            ],
            isLive,
          ),
        )
      : statLine

    return (
      <Box flexDirection="column" rowGap={1}>
        <Box flexDirection="column">
          {header}
          {stats}
        </Box>
        {tabs}
        {v.tab === 'agents' ? agentsTab() : v.tab === 'activity' ? activityTab() : v.tab === 'tasks' ? tasksTab() : tokensTab()}
        <Box flexDirection="row" columnGap={1} flexWrap="wrap">
          <Text dimColor>Recorded from session events · no model calls ·</Text>
          <Link href={WEB_URL} label="web dashboard" />
        </Box>
      </Box>
    )
  })
}
