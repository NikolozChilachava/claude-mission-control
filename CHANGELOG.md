# Changelog

All notable changes to Claude Mission Control are documented here.

## [1.1.0] - 2026-10-13

### Added

- Native Claude Code Mission Control mod beside the web dashboard.
- Immediate `/mission-control` command to toggle, open, close, report status, reset recorded state or explain how to start the web dashboard.
- Agents, Activity, Tasks and Tokens tabs, with agent hierarchy, details and recent tool timelines.
- SVG headline tiles, fleet timeline, task progress and token panels on surfaces with an `Svg` element; text rendering in terminals.
- Automatic opening when a subagent starts, without taking the keyboard, with an `autoOpen` option and respect for a closed pane.
- Estimated cost per loop from recorded tokens and a list-price table, separate from Claude Code's own session cost.
- TypeScript mod test suites for pure logic and hook behavior, including terminal and desktop render trees, plus Python static guards.
- A CI job that validates and tests the mod using Claude Code on Node 22.

### Unchanged

- The Python web dashboard and its optional lifecycle and task hooks remain supported and independent of the mod.

### Known limitations

- Loops with no agent card are not shown, including workflow agents, compaction and memory forks.
- A teammate idle between turns shows as done until it wakes.
- At most 40 agents, 60 activity items and 100 tasks are kept.
- State does not survive the session.
- Agents started before the mod loaded are not shown.
- Estimated cost depends on a price table that can go out of date.

## [1.0.0] - 2026-10-13

### Initial public version

- Local live dashboard for Claude Code sessions and subagents.
- Session selector, agent cards and searchable session activity.
- Per-agent model, recorded tool actions and token usage.
- Optional lifecycle and task hooks with settings backup.
- Task completion progress based only on recorded tasks.
- Demo mode and detail inspector.
- Python standard-library server; no API keys, dependencies or external telemetry.

### Known limitations

- The dashboard cannot read every Claude Desktop cloud/background task.
- Hook state may be stale after crashes, and uninstrumented tasks may show as Recent/Unknown.
- Task percentages are based on explicit task records, not completion predictions.
- Token totals are transcript-derived and may not match subscription usage.

## Future

Suggestions and improvements can be tracked using GitHub Issues. Version 1 focuses on dependable passive monitoring; future enhancements can add visualizations and integrations.
