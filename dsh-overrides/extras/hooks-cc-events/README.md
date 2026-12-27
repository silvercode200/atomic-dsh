# @deepseek-ai/dsh-hooks-cc-events

Bridge for the three Claude Code hook events that `@deepseek-ai/dsh-hooks-claude-code`
does not own. It reads the same Claude Code `hooks` config file (the `configPath`
of the `hooks-cc` insert) and runs only `PostToolUseFailure`, `PreCompact`, and
`SessionEnd` command hooks.

## Event mapping

| Claude Code event | dsh seam | Payload extra fields | Output semantics |
|---|---|---|---|
| `PostToolUseFailure` | `tools/post-execute` waterfall, `result.isError === true` | `tool_name`, `tool_input`, `tool_use_id`, `error` | `exit 2` / JSON deny → `{kind:"block"}` with stderr (or `permissionDecisionReason`) as feedback; everything else passes through |
| `PreCompact` | `session/event` with `event.type === "compaction/start"` | `trigger` (`manual` when a command initiated the compaction, else `auto`), `custom_instructions` (`""`) | observational: the compaction is already appended to the session log, hook output cannot block it |
| `SessionEnd` | `session/disposed`, plus `agent/disposed` and a plugin-disposal fallback | `reason` (always `other`) | observational |

Base payload on every event: `session_id`, `transcript_path` (session persistence
path or `""`), `cwd`, `hook_event_name`.

Runs go through `@deepseek-ai/dsh-hook-protocol` (`runHook`): stdin JSON with a
trailing newline, `CLAUDE_PROJECT_DIR` in the environment, cwd = session cwd,
sandbox `danger-full-access` (core patch 12), per-hook `timeout` in seconds.
Hook records (`hook/invoked` / `hook/result`) are appended when an open turn is
known (`PostToolUseFailure`; `PreCompact` uses `event.data.turn`).

## Limitations

- `tool_name` is the dsh tool name (`bash`, `write`, `ask_user_question`), not the
  Claude Code name (`Bash`, `Write`, `AskUserQuestion`). Scripts that compare
  names must accept the dsh spelling.
- `PreCompact` does not wait for the hooks and cannot block the compaction.
- `SessionEnd` fires when the session store disposes the session. Headless
  `run()` does not dispose its session; the TUI `/exit` teardown reaches the
  plugin only if the app disposes the fiber. The plugin-disposal fallback and
  the `agent/disposed` listener cover the teardown paths that do dispose.
  SessionEnd runs are fire-and-forget: they are not aborted or awaited by
  plugin disposal.
- Matchers on `PreCompact` / `SessionEnd` are discarded (Claude Code has no
  matcher subject there). `PostToolUseFailure` matchers follow the shared
  Claude Code matcher rules (literal pipe alternatives, otherwise regex).
- Only `type: "command"` hooks run; other types are warned and skipped.
- A missing or unparsable config warns and registers no hooks; boot continues.

## Registration

`package.json` declares `dsh.bundle.patch`, so the package mounts as a profile
bundle (`dsh.profile.bundles` in the profile manifest). That layer survives
`/settings` regeneration of the profile's own `cordis.patch.yml`.

```yaml
- insert:
    - id: hooks-cc-events
      name: '@deepseek-ai/dsh-hooks-cc-events'
      config:
        configPath: ~/.claude/hooks/dsh/tui-hooks.json
```

`configPath` is the same file `hooks-cc` reads; both bridges own disjoint event
sets.
