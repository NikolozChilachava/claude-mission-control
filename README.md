# Claude Mission Control

Claude Mission Control provides two interfaces for watching Claude Code subagents: a native pane that records session events, and a local Python web dashboard that reads transcripts and optional hook metadata. Both show recorded activity, task progress and token counts; the native pane also shows estimated cost per loop.

**Version 1.1.0**

## Two ways to watch your agents

| | Native pane (mod) | Web dashboard |
|---|---|---|
| Where it draws | Inside Claude Code, with placement chosen by the host | A browser or Claude Desktop's Browser pane |
| What it needs | A Claude Code host with mod support; see requirements below | Python 3.9+ and local Claude Code transcripts |
| How it gets data | Session events and Claude Code's session usage API | Local transcript and task files, plus optional lifecycle and task hooks |
| When to pick it | Watch agents in the current session without starting a server | Browse local projects and sessions through a separate web interface |

## Native pane: the Mission Control mod

### Requirements

Use Claude Code 2.1.287 or later in a terminal, or a Claude Desktop app whose bundled Claude Code is 2.1.286 or later. Check with `/status` in a local Code-tab session. Mods are an early-access Claude Code feature and their API can change between releases. Tested with Claude Code 2.1.292 on Windows 11.

### Install

From a terminal session of Claude Code:

```text
/plugin marketplace add NikolozChilachava/claude-mission-control
/plugin install mission-control@claude-mission-control
/reload-plugins
```

Or from a shell:

```shell
claude plugin marketplace add NikolozChilachava/claude-mission-control
claude plugin install mission-control@claude-mission-control
```

`/plugin install` is a terminal command. The Desktop app's Code tab answers that it is not available there. A mod installed at the user scope from a terminal also loads in the Desktop app's local sessions.

To try it for one session from a clone, run this from the clone's parent directory:

```shell
claude --plugin-dir ./claude-mission-control
```

For the Desktop app without installing, set `CLAUDE_CODE_PLUGIN_DIRS` to the clone's absolute path in the `env` block of `~/.claude/settings.json`.

### Trust

A mod is code that runs with your permissions. On a clone, `claude plugin validate .` lists exactly which events it hooks and which API calls it makes. Its calls line is:

```text
./register.tsx calls: $.agent.list (via reconcileAgents), $.clock.every (via keepTicking), $.clock.now, $.command.register, $.session.model, $.session.usage (via refreshUsage), $.state.get, $.state.set, $.ui.close, $.ui.invalidate (via keepTicking), $.ui.open, $.ui.panes (via isOpen), $.ui.resolve, $.ui.toast (via openUnasked)
```

### Use

| Command | Effect |
|---|---|
| `/mission-control` | Toggle the pane |
| `/mission-control open` | Open the pane |
| `/mission-control close` | Close the pane |
| `/mission-control status` | Print a text summary; use this where no surface draws panes, such as `claude -p` or the VS Code panel |
| `/mission-control reset` | Clear finished agents, activity and tasks |
| `/mission-control web` | Say how to start the web dashboard |

The command is registered `immediate`, so it runs while Claude is working. While the pane has the keyboard (`ctrl+x tab` in a terminal), press `1`-`4` to switch between Agents, Activity, Tasks and Tokens. Press `a`, `r` or `f` to filter all, active or finished agents. Press an agent's row to open or close its details.

### What you see

| Tab | Recorded information |
|---|---|
| Agents | Hierarchy by who spawned whom, name, model, run time and current action. Details show task description, type, parent, model id, tokens by kind, context of its latest request, estimated cost, model requests, tool calls, errors, its own task progress and a timeline of its latest tool calls. |
| Activity | The latest 30 events |
| Tasks | A progress bar and the task list |
| Tokens | Session context, session cost, plan limits, tokens per loop and estimated cost per loop |

On a surface with an `Svg` element (the Desktop app, VS Code, mobile), the headline tiles, fleet with a shared timeline, progress bar and token bars are drawn as SVG. A terminal draws the same facts as text. Pane availability depends on the host, as described below.

### When it opens

With the `autoOpen` option on (the default), the pane opens when a subagent starts. Automatic opening never takes the keyboard. Where Claude Code will not seat an unasked pane, a toast says `/mission-control` opens it. In a terminal, that applies below 144 columns, or below 110 after you have opened it once yourself.

Once you close the pane, it is not opened unasked again in that session. `/mission-control open` reopens it. Turn `autoOpen` off in `/config`, or under `pluginConfigs` in `settings.json`.

### Where it runs

| Surface | Behavior |
|---|---|
| Terminal fullscreen | Docked beside the transcript |
| Terminal main screen | Inline above the prompt as a short summary (header, totals, up to three running agents and a task bar) until the pane has the keyboard (`ctrl+x tab` or `/mission-control open`), when it draws the whole dashboard |
| Desktop app Code tab | The pane with SVG panels; the app chooses its placement |
| VS Code chat panel and `claude -p` | Hooks run but nothing is drawn; use `/mission-control status` |
| WSL sessions in the Desktop app | Plugins are not available there |

This release was verified on Windows by automated tests on both the `terminal` and `desktop` surfaces and by loading it in a real Claude Code 2.1.292 session. The test kit checks the tree a hook returns, not the pixels an app paints. The Desktop app's placement of a pane is the app's own.

### What is measured, what is estimated

| Figure | Source | Note |
|---|---|---|
| Agents, hierarchy, type, task | `agent.spawn` | The Agent call's own short description; the prompt is never stored |
| Model | `turn.step` | The id the API reported for that loop's latest request; before its first request, the spawn's resolved model |
| Current action, timeline, tool and error counts | `tool.call` | Tool name, plus a file's base name for Read, Edit, Write and NotebookEdit; never a command, pattern, URL, query or prompt |
| Run time | `agent.spawn` to `turn.complete` | Wall clock |
| Tokens per loop | `turn.step` usage | Input, output, cache read and cache write, summed per loop |
| Context per agent | `turn.step` usage | The whole input of its latest request |
| Session context, session cost, plan limits | `session.measure`, `$.session.usage()` | Claude Code's own figures |
| Cost per loop | Estimate | Recorded tokens times Anthropic's published list prices (read 2026-10-13), cache writes at the 5-minute rate, Haiku 5.5 at its up-to-100K-token rate; a model with no list price shows no cost. Not a bill. |
| Task progress | TaskCreate, TaskUpdate, TodoWrite calls and the TaskCreated / TaskCompleted events | Completed over total; with no recorded tasks there is no percentage |

### Passive by construction

Every observing hook passes its event on unchanged. It never denies, rewrites or delays a tool call, prompt or subagent beyond its own bookkeeping. A hook that fails is skipped by Claude Code and the session continues. The mod makes no model call or network request, starts no process and reads or writes no file. Its state lives in session state and ends with the session; `/clear` resets it.

It uses zero extra tokens, with one exception: `/mission-control status`, `web` and `reset` print a line in the transcript, which Claude can read like any command output. `open`, `close` and the toggle print nothing where the pane is drawn. Where the pane cannot be placed, opening it returns a text summary instead.

### Limits

- Loops with no agent card are not shown, including workflow agents, compaction and memory forks.
- A teammate idle between turns shows as done until it wakes.
- At most 40 agents, 60 activity items and 100 tasks are kept.
- State does not survive the session.
- Agents started before the mod loaded are not shown.
- Estimated cost depends on a price table that can go out of date.

## Web dashboard

The Python web dashboard and its optional hooks are unchanged in 1.1.0 and independent of the mod.

### What you can see

- **Agent fleet:** recorded subagents, model names, lifecycle status, task descriptions and recent actions.
- **Resource telemetry:** transcript-reported input/output/cache tokens and tool calls.
- **Task progress:** only when Claude explicitly creates/completes tasks; never a guessed completion percentage.
- **Agent inspector:** click an agent to inspect observed activity and token breakdown.
- **Demo mode:** clearly-labelled sample data for trying the interface.

**Privacy:** This is a passive **local observer**, not a cloud service. It does not modify your Claude sessions or access hidden reasoning.


### Quick start (Windows)

1. Install Python 3.9+ if necessary (`py -3 --version` in PowerShell).
2. Download the v1.1.0 source ZIP from the GitHub repository, extract it, and double-click **`START-WINDOWS.bat`**. Leave the terminal running.
3. In Claude Desktop's **Code** tab, press **Ctrl+Shift+B** to open the Browser pane (or click the globe/Browser icon).
4. Navigate that pane to **`http://localhost:47821`**, or ask Claude in that code session: **"Open http://localhost:47821 in your Browser pane."** You can also open the URL in Chrome/Edge.
5. Pick your local project/session from the session dropdown. The dashboard refreshes automatically about every 2.5 seconds.

To try the interface before a session starts, click **Demo mode**. Demo content is *explicitly fictional* and not live agent data.

### Optional: agent start/stop and task progress events

This is not required to monitor transcripts. Without hooks, an agent that changed its transcript recently is labelled **Recent**, NOT **Running**, because an active file does not guarantee the agent is running.

To enable more reliable lifecycle signals, **close Claude Desktop first** and run:

```powershell
py -3 install_hooks.py
```

**Warning:** This changes your global Claude Code hooks configuration. Review `install_hooks.py` before running it. The hooks invoke a local Python process on matching events.

This makes a timestamped backup of `~/.claude/settings.json`, then **merges** in extra hook entries, preserving any existing hooks. On new agent start/stop, Claude records an event. For progress percentages, Claude must actually use its TaskCreate / TaskCompleted tools or persisted tasks; the dashboard never fabricates completion percentages.

The hook script only records event names, session IDs, agent IDs/types, task IDs and short task titles. **It does not copy chat prompts, command bodies, tool inputs or outputs.** The original transcript files are read, never modified.

Hooks are optional and may not run on older Claude Code / Desktop versions. Tasks/events produced before installation cannot be reconstructed perfectly. Settings modifications are explicit and opt-in.

### What is real / what is not

| Signal | Source | Notes |
|---|---|---|
| Agent hierarchy and description | `~/.claude/projects/.../<session>/subagents/agent-*.meta.json` | Parent ID available in newer transcript formats |
| Model, tool activity | Local JSONL subagent transcripts | Model per agent; tool names only (not secrets) |
| Tokens | JSONL model usage | Deduplicated by `message.id`; includes cache reads/writes; **not billing cost** |
| Agent Running/Done | Optional lifecycle hooks | Without hooks show `Recent` / `Unknown`. Stale hook signals possible after an app crash. |
| Progress % | Claude task files or optional task hooks | Only shown if there are tracked tasks; **not a prediction of remaining work** |
| Future plans | Not reliably available | Private reasoning is never accessible. A recorded task list is the closest supported proxy. |
| All task types | Only Claude Code local sessions | Cloud sessions, some special desktop tasks, remote WSL and unsupported formats may not appear. |

The reader parses up to the **most recent 35 MB** of any individual transcript. If a transcript exceeds that size, totals may be **partial**, and the dashboard marks them accordingly. Most recently active sessions are scanned first.

### Privacy & safety

- HTTP listener is **bound to 127.0.0.1 only**; not accessible from other devices by default.
- Does not upload any data. No CDN, analytics, API key or telemetry. Zero dependencies beyond Python 3.9+.
- Read-only session scanner. The *optional* installer changes Claude settings by adding hooks with an explicit backup; the optional hook logger writes its own metadata file under `.claude`.
- Does not reveal prompt text, bash command bodies or model hidden reasoning.
- Keep the local dashboard private if your transcripts contain sensitive metadata; the observed tool filenames and task names can still be private.

### Terminal use

```powershell
py -3 server.py --port 47821
```

For WSL, set `CLAUDE_HOME` to a mapped folder (`/mnt/c/Users/.../.claude`), then start the server in WSL. For custom ports, pass `--port` and change the Browser URL to match.

Stop with **Ctrl+C** in the server terminal.

### Troubleshooting

- No projects found: verify that `%USERPROFILE%\.claude\projects` has your session transcripts. This dashboard does not use the Claude Desktop UI's private internal task API.
- No tokens / agent status: the agent may not yet have written a transcript, may run in the cloud, or your Claude format may differ. Model and token counts require `message.usage` in the JSONL.
- Browser pane not visible: select Claude Code's **Code tab**, then **Ctrl+Shift+B**. Not the Chat tab.
- A hook reports Running forever: the session may have crashed before its stop event; the badge is a hook-based best-effort status, not proof of a live process.

Built as a separate web app running **inside the Claude Browser pane**. It does **not replace or restyle** Claude's native Background Tasks popup.

### What this does NOT do

- It cannot force Claude Desktop to display the Browser pane automatically. Open it once and keep it beside your work.
- The Python server does not spend model tokens to refresh. Your actual agents still spend their normal tokens.
- The optional hook installer **records metadata**; it does **not** launch the server or browser automatically.
- A public GitHub repository contains the **application source only**, never your local Claude transcripts, credentials or hook logs.

## Development

Run these checks from the repository root:

```shell
claude plugin validate .
claude plugin test .
python -m unittest discover -s tests -v
```

The mod suite contains 46 tests in `tests/*.test.ts`. The Python suite includes static guards for the mod and tests for the web dashboard. The two Claude plugin commands run without a session, a sign-in or the network.

| File | Responsibility |
|---|---|
| `hooks/register.tsx` | Hooks and drawing |
| `hooks/core.ts` | Pure logic |
| `hooks/svg.ts` | SVG panels |
| `types/index.d.ts` | State contract |

For type-checking, run `tsc -p .` once Claude Code has written `.claude-plugin/types/` beside a loaded mod. It does that for a mod loaded with `--plugin-dir` in an interactive session.

## Acknowledgements

The design drew ideas from [Flightdeck](https://github.com/scasella/claude-flightdeck) (MIT) and Anthropic's sample mods; no code was copied.

## Contributing and planned updates

This repository starts at **v1.0.0**. Future versions will focus on richer agent timelines, improved progress reporting, and broader Claude Desktop compatibility. Bug reports and feature requests are welcome via GitHub Issues.

See [CHANGELOG.md](CHANGELOG.md) for version history.

## License

No open-source license has been selected yet. Public availability on GitHub does not itself grant permission to reuse, modify or redistribute this code.
