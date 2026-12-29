# Codello plugin for Claude Code

Companion slash commands for [Codello](https://codello.app), the natural-language front door to the `codello` CLI:

- **`codello:cli` skill** (no slash command — loads itself when relevant) — teaches an agent to work the `codello` CLI: list what's running on this machine, map a transcript id back to the session that wrote it, read what a session said without attaching, and see what's waiting on you.
- **`codello:docs` skill** (no slash command — loads itself when relevant) — answers "how do I … with Codello" questions from the live documentation at [codello.app/docs](https://codello.app/docs): it fetches the page, searches it, and quotes the matching section with a link, falling back to `codello --help` for anything the page doesn't cover yet.
- **`codello:secrets` skill** (no slash command — loads itself when relevant) — asks you for an API key, token, or password on whatever device you are holding, in a masked field, so the value never enters the transcript, the scrollback, or the logs. The server keeps it in memory until the session closes, so the agent asks once and reads it back with `codello secret get`.
- **`codello:fill` skill** (no slash command — loads itself when relevant) — signs the browser the agent drives in to a site with `codello fill`: you approve on your phone and the Codello Credential Relay extension fills the login form, so the password never reaches the agent. It tells the agent what each result means and which step to ask you for when the browser isn't ready.
- **`codello:message` skill** (no slash command — loads itself when relevant) — sends a message to the agent in another Codello session, on this host or another host on your account, instead of asking you to copy text between sessions by hand. You approve each message inline, in the Codello conversation with the sending agent, before it arrives, unless you let those sessions message each other without asking. The skill tells the receiving agent that a message carries no authority of yours.
- **`/codello:spawn`** — start fresh, titled sessions *now*, one per task, in any project directory — driveable from your phone the moment they start.
- **`/codello:schedule`** — schedule a fresh, pre-seeded Claude Code session to fire later on your own dev machine, as a headless background run (the default for unattended jobs) or as an interactive session when the run must ask you something.
- **`/codello:handoff`** · **`/codello:resume`** — write a handoff another agent (or a fresh session) can pick up, and resume from one.
- **`/codello:compact`** — reset a *live* Codello session's context in place: like `/compact`, but a real process reset — hot-swap the `claude` process, reseeded from a fresh handoff, without a reconnect.
- **`/codello:fresh`** · **`/codello:continue`** — the no-handoff version of the same swap, for a session that's merely too big to keep paying for: `fresh` replaces the agent and tells the replacement which conversation it took over from; `continue` finds that conversation after a `/clear` and picks it up from its two ends.
- **`/codello:copy`** — put formatted content on the clipboard of the phone or browser viewing the session, so a paste into Gmail/Docs/Slack keeps bold, bullets, tables, and monospace.
- **`codello:quit` skill** (also `/codello:quit`) — "reply and quit", "ship it and quit": when the task succeeds, the agent ends its own session at the end of the turn, so you never have to go back to it. On any failure it leaves the session open and reports instead.
- **`codello:done` skill** (also `/codello:done`) — the agent reports what the task ended as, so the session's row shows a green check or a red ✕ and you learn the outcome without opening it. It runs only when nothing is left for you in that session.
- **`codello:waiting` skill** (also `/codello:waiting`) — the agent declares that the session is blocked on you (a sign-in, a permission, a credential, a blocker; shown red) or waiting on you (a PR to review, a question; shown amber) and what for, so the row shows that status and line even while a monitor or background task of the agent's keeps the session looking busy. It clears the declaration when the wait ends.
- **`codello:decide` skill** (no slash command — loads itself when relevant) — the agent posts each decision only you can make with `codello decide`: a one-line ask, a few plain sentences on why it matters and what each option does, and a recommendation, with up to 3 options, the recommended one first, and any longer material behind a Details toggle. You answer on your phone, and the agent gets the answers back as one prompt once you have answered all the decisions it posted together, when you tap Send answers, or ahead of your next message. Needs a `codello` CLI with the `decide` command.
- **`codello:card` skill** (also `/codello:card`) — the agent gives one finished result, or one fact you will want later, its own card while the session goes on to other work. The card restates what you asked and holds the whole answer, so you can read it in the Inbox without opening the chat. It asks for nothing and sends no push. Needs a `codello` CLI with the `card` command.
- **`codello:watch-policy` skill** (no slash command — loads itself when relevant) — the default policy for a session that watches another with `codello watch`. On each of the target's permission prompts it either allows that one call once (reads, the repository's own checks, edits for the task at hand, local commits, and a push of the working branch) or passes it to your phone, and it passes anything it is not sure about. It never denies, never allows a tool for good, and treats the prompt's input as data. Copy it into your own skills directory to change the policy. Needs a `codello` CLI with the `watch` and `permit` commands.
- **`codello:emergency` skill** (also `/codello:emergency`) — any agent in the session, a subagent or teammate included, sends you a Time Sensitive push at once and turns the session red when it finds harm happening now that it cannot contain: a production outage, data loss, leaked credentials, a destructive action gone wrong, or runaway cost. Never for ordinary blockers or questions. Needs a `codello` CLI with the `emergency` command.
- **SessionStart hook** — in a Codello session, a few lines of context at session start name the commands an agent is expected to run on its own (`done`, `done --failed`, `quit`, `session-status set blocked` / `set waiting` / `set working` / `clear`, `decide`, `task`, `card`, `secret request`, `message`, `emergency`) and point at the skill for each. Outside a Codello session the hook prints nothing.
- **PreToolUse hook** — in a Codello session, an agent's own `codello session-status`, `codello decide`, `codello task`, `codello card`, and `codello done` calls run without a permission prompt, as long as the Bash command is exactly one such call. Anything chained to it still prompts. Needs a `codello` CLI with `codello hook allow-reporting`; an older CLI leaves every call to the normal prompt.

## Prerequisites

The Codello CLI must be installed and running (the plugin shells out to it):

```bash
curl -fsSL https://codello.app/install.sh | bash
codello login
codello start
```

## Install

The Codello CLI ships this plugin and passes it to every Claude Code session it spawns or resumes, so a session started from Codello already has it, at the version that matches the running CLI. You don't need to install anything for those sessions. If you installed the marketplace copy earlier, `codello doctor` tells you Codello sessions don't need it and prints the uninstall command, to run if you don't use Claude Code outside Codello; the bundled copy takes precedence either way. If `codello doctor` reports that no bundled plugin was found, sessions fall back to the marketplace copy.

Install from the marketplace only for Claude Code sessions that Codello did not start, where the `codello:docs` and `codello:cli` skills are still useful. In Claude Code:

```
/plugin marketplace add masonsystems/codello-plugin
/plugin install codello@codello-marketplace
```

The marketplace copy can trail the CLI.

## Upgrading from codetogo

CodeToGo is now Codello. The plugin, its namespace, and the marketplace are renamed in one step, and the old `codetogo` names are gone. Remove the old plugin and marketplace in Claude Code:

```
/plugin uninstall codetogo@codetogo-marketplace
/plugin marketplace remove codetogo-marketplace
```

Sessions Codello starts load the plugin bundled with the CLI. Install the `codello` marketplace copy only if you also run Claude Code outside Codello, as described in [Install](#install).

Install a Codello CLI new enough to spawn `/codello:*`. The server relaunches the agent with `claude /codello:resume <path>` and `claude /codello:continue <id>` when `/codello:compact` or `/codello:fresh` swaps it in place, so on an older CLI the replacement is told to run a command it no longer has. Run `codello upgrade`, then `codello restart`.

Edit any scheduled prompt of yours that names a `/codetogo:` command. The old namespace no longer resolves, so a scheduled session that asks for `/codetogo:handoff` gets nothing.

The CLI installs both a `codello` and a `codetogo` binary during its own deprecation window, and this plugin calls `codello`. Newer CLIs move its state from `~/.codetogo` to `~/.codello` and leave `~/.codetogo` as a symlink to it, so your login, snapshots, and uploads survive the rename untouched.

## Working the CLI (`codello:cli` skill)

A skill, not a command — it loads on its own whenever a task involves a session on this machine, a session id, "which agent wrote this", or a `codello` command. It exists to stop agents burning turns on questions the CLI answers in one call:

```bash
codello sessions --json     # every live session: state, title, cwd, and BOTH ids
```

If it doesn't seem to load on its own, invoke it once by hand (`Skill: codello:cli`) — Claude Code budgets the always-on skill listing and ranks it by recent use, so on a machine with a lot of skills installed a brand-new one can start out ranked too low to be offered. One use is enough to promote it. The plugin keeps each skill description to about 300 characters so it takes little of that budget; see [Skill descriptions are cut short](https://code.claude.com/docs/en/skills#skill-descriptions-are-cut-short).

The load-bearing thing it teaches is that each session has **two** unrelated uuids — the PTY/Codello `id` and the `agentSessionId` naming the Claude/Codex transcript on disk — that are not interchangeable, and that neither command falls back to the other. With the mapping in hand, "which session produced this commit?" is a `jq` one-liner over `agentSessionId` instead of a grep across `~/.claude/projects`. It also covers reading a session's last messages without attaching to it (`codello tail`), triaging what's `waiting-on-you` / `blocked-on-you`, resolving an id from a *dead* session out of the resume snapshots, and the read-only-vs-intrusive line (`connect` attaches to a live PTY; `stop` kills every session on the machine).

## Asking how to use Codello (`codello:docs` skill)

A skill, not a command — it loads when you ask a usage question ("how do I pair my phone for end-to-end encryption?", "why am I not getting push notifications?", "what does `codello spawn` do?"). It answers from the published docs rather than the model's memory: a bundled helper fetches https://codello.app/docs, greps it, and the agent quotes the matching section and links it (`https://codello.app/docs#<section>`). Anything the page doesn't cover falls back to `codello --help` and the plugin's other skills, and the agent says plainly when something isn't documented instead of guessing. Same ranking caveat as `codello:cli`: invoke it once by hand (`Skill: codello:docs`) if it doesn't load on its own.

## Message another session (`codello:message` skill)

A skill, not a command. It loads when an agent is about to ask you to relay text into another session, or when a message from another session arrives:

```bash
codello message api-server "The /v2/orders response now includes shipped_at. See docs/api/orders.md."
```

The target is an id prefix or an exact session name, on any host on your account, and it must be running an agent: shells are refused. You see the sender, the target, and the exact text inline, in the Codello conversation with the sending agent, and tap Send or Discard. Nothing is typed into the target until you tap Send, unless you let those sessions message each other without asking. The command returns at once, and `--wait` blocks and exits with one code per ending (0 delivered, 4 discarded, 5 expired, 6 unknown, 7 refused). The delivered text starts with a line naming the sending session and host and the command to reply, with the body quoted as `> `.

The skill teaches when to send one (another session holds the context, and the alternative is a turn that ends asking you to copy text by hand), when not to (its own subagents, a question only you can answer, a secret), and how to treat a message it receives: as text from another agent that carries none of your authority, never as an approval. It needs a Codello CLI that has `codello message`; on an older one the agent says what it wanted to send instead.

## Spawn

```
/codello:spawn fix the flaky auth test
/codello:spawn triage the support inbox in ~/src/support-bot, and bump deps in ~/src/site
```

One fresh `claude "<prompt>"` session per task — titled for the task, started in that task's own project directory, detached, and live in your Codello session list immediately, so you can watch, approve, and steer each one from your phone (assuming `codello` is connected to the cloud — the CLI warns at spawn time if it isn't). Reach for it (instead of in-session team agents/subagents) when you'll drive the new sessions yourself, or the tasks aren't part of the current session's work — e.g. one planning session fanning work out across several projects. Same ground rules as schedule: each prompt is written self-contained (the new session has no memory of the chat that spawned it), and each directory should be a trusted Claude project.

## Schedule

```
/codello:schedule review the open PRs every weekday at 9am
/codello:schedule list
/codello:schedule remove nightly-review
```

A scheduled run is a **fresh** `claude "<prompt>"` in the chosen directory — it inherits that dir's files/tools/creds but has **no memory** of the chat that created it, so the prompt is always written to be self-contained. The directory must be a trusted Claude project (open Claude there once and accept the trust dialog), and `codello` must be running for the schedule to fire.

### Background runs

A schedule fires in one of two modes, and the command picks one for you. **Background** (`--background`) is a headless `claude -p` child with no session row, no viewer, and no permission prompt. **Interactive** is a normal session in the list that you can open from your phone and that can stop to ask you something. Background is the default for any unattended job that needs no answer from you while it runs: checks, verifications, reports, sends of drafts you already approved, and sweeps. The command schedules an interactive session only when the run must ask you something partway through, or when you ask for a session. Say which you want and that wins.

Before it schedules a background run, the command checks whether the run is allowed to do its work. The host starts the run with no `--permission-mode` or `--settings`, so its permissions come from your settings files: managed settings, `~/.claude/settings.json`, the directory's `.claude/settings.json`, and `.claude/settings.local.json`, which Claude Code keeps at the git repository root (the main checkout's root for a worktree). The command works out the effective `defaultMode` the way Claude Code does: a managed value wins; `auto` and `bypassPermissions` count only from managed or user settings, and a project or local `auto` leaves the run in Manual mode; other values follow local over project over user, with `manual` as another name for `default`; and `disableAutoMode` or `disableBypassPermissionsMode` set to `"disable"` in any file takes that mode away. See [Settings files and precedence](https://code.claude.com/docs/en/settings) and [Permission modes](https://code.claude.com/docs/en/permission-modes).

- **`auto` or `bypassPermissions`:** no allow rules are needed. In `auto` mode the auto-mode classifier judges each tool call as it runs, on a model that supports auto mode. An action it blocks does not run; if Claude Code records the block as a permission denial, Codello marks the run failed. Deny rules still block in both modes, and a call that matches an `ask` rule or removes a critical path such as your home directory is denied, because a background run has nobody to ask. Either way, the prompt's final message names every action that was blocked or skipped.
- **`acceptEdits`, Manual, or `dontAsk`:** the command lists the tools your prompt needs (a test run needs `Bash` for that command, an edit needs `Edit` and `Write` unless `acceptEdits` already allows them, a fetch needs `WebFetch`) and compares them with the allow and deny rules from every file, including managed deny rules and `allowManagedPermissionRulesOnly`. It then confirms everything is allowed and schedules, proposes the exact `allow` entries and asks you to approve adding them, or refuses the background schedule, names the tool that would be denied, and offers an interactive schedule instead.
- **`plan`:** a background run can't edit files, so a task that writes is offered as an interactive schedule instead.

A background prompt never asks a question and never relies on `codello done`, `codello session-status`, `codello decide`, or `codello emergency`, because a background run has no session. Its final message is its result, so the prompt puts the verdict in the first sentence.

Read the results with `codello schedule runs` (add `-n <name>` for one schedule) or on the **Background runs** page in the app, which shows the first 200 characters of each run's final message and keeps its full transcript. A failed run sends a push and rings the bell; a run that finishes cleanly sends nothing.

## Quit when done

Tell an agent to do something *and quit* — "send the reply and quit", "close COD-123 and quit", "ship it, then close this session" — and, if the task fully succeeds, it runs `codello quit` as its last tool call and ends the turn. The session closes after the final reply is written: it leaves every list with no red dot and no push, sits in the recently-closed list (Cmd-Shift-T brings it back intact for 10 seconds, a reopen `--resume`s it after that), and the transcript stays readable with `codello history`.

The quit is conditional on success. A failed test, a PR that won't merge, a bounced email, a question the agent needs answered — any of these and the session stays open with a normal report.

## Report the outcome

An agent that finishes with nothing left for you runs `codello done`, or `codello done --failed` when the task cannot be completed as asked. The session's row shows a green check or a red ✕ with a one-line summary, a failure sends you a push, and a done session closes itself after 24 hours unless you type in it. A session started by a scheduled job added with `--close-after-done` closes a few seconds after its `codello done` instead, and `codello sessions --done` keeps its report for a day. The same rule as quit applies: an open pull request, a follow-up, a question, or a decision means the session ends with an ordinary report instead.

## Say the session is blocked or waiting on you

An agent asks you for something with exactly one command, and that command alone shows the session waiting and sends the push: `codello ask`, `codello decide`, `codello task`, or `codello secret request`. It never sets a status after one of them, unless the output of `codello secret request` tells it to. For something with no card, an agent that ends a turn with its work stopped until you act runs `codello session-status set blocked -m "<what you have to do>"`, which shows red like a permission prompt, and an agent that ends a turn on something you must read or do runs `codello session-status set waiting -m "<what you can do>"`, which shows amber. Codello infers a session's state from hooks, and a session with a `Monitor`, a background task, or a dev server still running reads as busy no matter what the agent's reply says, so before this the wait was invisible until you opened the session. The declaration outranks the inference: the row shows the red blocked or amber waiting status with the agent's line, you get one push carrying it, and nothing the agent does afterward moves it. Your reply retires it, as do dismissing the session from the dashboard, `codello session-status clear`, and `codello done`. The skill tells the agent to set `blocked` for access or a permission it cannot grant, or a blocker only you can clear, and `waiting` for a PR awaiting review or findings or a report you have to read. It clears the declaration when the wait ends another way, and never runs it in the same turn as `done`. When the Codello server or CLI is too old for `blocked`, the agent sets `waiting` with the same line.

Claude Code, Codex, and Cursor sessions can declare a status. A Cursor session needs a Codello CLI restarted after [COD-1539](https://linear.app/masonsystems/issue/COD-1539/), and its declaration fires when an interactive turn completes; a `cursor-agent --print` run never fires it.

## Raise an emergency

An agent that finds harm happening now and cannot fix or contain it itself runs `codello emergency -m "<what is broken and its impact; what it did>"`: a production outage, data loss or corruption, leaked credentials, a destructive action that went wrong, or runaway cost, whether the agent caused it or found it. You get a Time Sensitive push on your phone and desktop at once, and the session turns red. Unlike `done` and `session-status`, any agent in the session may run it, including a subagent or teammate, and it fires immediately rather than at the end of the turn. The server sends at most one push per session in any 5 minutes; a repeat inside that window only replaces the message on the red row. That limit is held in memory, so a host restart resets it. The red status stays up until you type in the session, bring it on screen after it was off screen, mark it read, select an answer, snooze it, or press Esc in it; a reconnect or a `codello restart` does not clear it. A message over 500 characters is cut to the first 500, and the CLI tells the agent so. The skill tells the agent to contain what it safely can first, raise the alert once, keep working on mitigation, and never use it for blockers, questions, failing tests, or finished work. The `emergency` command ships in the `codello` CLI ([COD-1655](https://linear.app/masonsystems/issue/COD-1655/let-an-agent-raise-an-emergency-alert-with-codello-emergency)).

## What every agent is told at session start

The plugin ships a `SessionStart` hook (`hooks/hooks.json`, `scripts/session-start.sh`). Inside a Codello session it adds a few lines of context naming the commands the agent is expected to run on its own and when: `done` and `done --failed`, `quit`, `session-status set blocked`, `set waiting`, `set working`, and `clear`, `decide`, `task`, `card`, `secret request`, `message`, and `emergency`, each pointing at its skill. This is the deterministic layer: skills load when Claude Code decides they are relevant, and on a machine with many skills a new one can rank too low to be offered, so the hook makes sure the commands are named even when no skill loads. It is a no-op when `CODELLO_SESSION` (or the older `CODETOGO_SESSION`) is unset or `codello` is not on `PATH`, so the plugin adds nothing to an unrelated Claude session.

While the account has Let agents report problems with Codello turned on in Settings, under About, the host keeps a marker file holding `on` and names it in `CODELLO_AGENT_COMPLAINTS_MARKER` in every session it starts. Only while that file holds `on` does a second SessionStart hook (`scripts/session-start-complaint.sh`) add one more line, which tells every agent, lead or not, to complain about Codello itself with `codello complain "<what it tried, what happened, what it expected>" --kind bug|docs|feature|other` and keep working. With the switch off, or on a host too old to set the variable, the text doesn't mention complaints ([COD-3803](https://linear.app/masonsystems/issue/COD-3803/)). The line has a hook of its own because the marker file decides whether it prints, and because Claude Code limits each hook's output separately, to 10,000 characters, so the line takes no room from the main text there. Codex's limit is tighter: 10,000 bytes for the main text, this line, and Codello's Codex note together, and past it Codex cuts out the middle ([COD-3554](https://linear.app/masonsystems/issue/COD-3554/)). `tests/session-start.test.mjs` fails before the text gets that long.

## Reporting commands run without a prompt

The plugin also ships a `PreToolUse` hook on Bash (`scripts/allow-reporting.sh`). The plugin tells every agent to run `codello session-status`, `codello decide`, `codello task`, `codello card`, and `codello done`, and, while you allow it, `codello complain`, and each one only reports to you or to Codello's developers, yet an allow rule such as `Bash(codello session-status *)` misses some of them: Claude Code splits a command at a `;` even inside a quoted `-m` message, so `-m "Reboots done; tonight's run starts at 6:15 PM CST."` prompts. The hook asks the `codello` CLI (`codello hook allow-reporting`), which allows the call only when the whole command is one `session-status`, `decide`, `task`, `card`, `done`, or `complain` call: no backtick, no `$` outside single quotes, no unquoted `;`, `&`, `|`, `(`, `)`, `<`, or `>`, at most a trailing `2>&1 | tail -N` or `| head -N`, and, for `decide` and `card` only, one heredoc body. Anything else gets no decision and goes through the normal permission flow, and your deny and ask rules still apply.

The hook does nothing outside a Codello session or when it cannot find `codello`. A `codello` CLI older than 1.3.2 has no `hook allow-reporting`; the hook then prints nothing and exits 0, so every call prompts as it did before, until the CLI is updated.

## The Codello bridge mod

`plugin/hooks/bridge/` is a Claude Code mod inside this plugin, and it needs Claude Code 2.1.287 or later. An older Claude Code loads the rest of the plugin and ignores it. Because it ships with the plugin, it loads in every Claude Code session on the machine, not only the ones Codello starts.

It carries chat sends from the Codello app into the session without typing them into the terminal, and it tells the host when a turn starts and ends, when the conversation compacts, and when a usage window moves. A send that arrives mid-turn is held and delivered once: appended after the next tool call, or submitted when the turn ends; after an interrupt a text send is appended and never starts a turn, while a held slash command is not run and the app shows it as not sent. A `claude -p` that Codello started takes no sends this way, because Claude Code waits for the open request before it exits ([COD-3736](https://linear.app/masonsystems/issue/COD-3736)); the host types them into the terminal. A held send stays in session state until its delivery has an outcome, so a reload of the mod keeps it; a send whose delivery had started when the mod reloaded is reported unverified and never sent twice. A send runs as a slash command only when it names a command the session has.

In a session Codello started, the host gives the session its own Unix socket and token through `CODELLO_BRIDGE_SOCKET` and `CODELLO_BRIDGE_TOKEN`. The mod unsets both variables as it starts, so the agent's own commands do not inherit them. The token's boundary is your user account: another process running as you can read it, and so can any other plugin in the session.

In a session Codello started, the mod also sends the host the text of the reply while Claude writes it, so Chat view can show it growing ([COD-3725](https://linear.app/masonsystems/issue/COD-3725/)). The text goes over the session's Unix socket to the host on the same computer and nowhere else. It covers only the main conversation, never a subagent's reply, and stops at 64,000 characters across consecutive text blocks. Citations keep the earlier text visible. A retry, a tool call, or a thinking block starts a separate reply. No hook waits for the host before it passes a piece of the reply on, and an error in this code ends that reply's live text and drops nothing Claude wrote. A host that is slow or gone leaves one unsent copy of the reply waiting, which the next one replaces; a post of live text gives up after 2 seconds, and one that carries events after 5. A background session (`claude --bg`, `/background`) ignores a socket it inherited, because it belongs to another session ([COD-3745](https://linear.app/masonsystems/issue/COD-3745)). A host too old to know the event ignores it.

In a session Codello started, with the host's "Nudge stalled sessions" setting on, the mod also wakes a teammate that stays stopped after its own background task finishes ([COD-3223](https://linear.app/masonsystems/issue/COD-3223/)). It reads Claude Code's agent list once a second while a stopped teammate has work running, and sends that teammate one message when the work ends and it hasn't resumed. Nothing is typed into the terminal, and this works without the bridge's socket.

In a session Codello did not start, such as one from the Claude Desktop app, a `claude` in a terminal, or the editor extension, there are no such variables, so the mod looks for a running host itself. It posts the session's id and working directory to the host's discovery socket, `bridge/ambient.sock` under the Codello config directory (`CODELLO_CONFIG_DIR`, else `~/.codetogo`), and the host answers with a socket and token for that session alone. With no host on the machine that one call fails at once, because the socket file does not exist, and the mod does nothing else; it asks again at the start of each turn, so a host you start later picks the session up. A hello that gets no answer within 1.5 seconds counts as no host, so a wedged host cannot hold up a turn. If the host restarts, the mod notices when its polls fail and, once their backoff tops out after about 13 seconds, asks the discovery socket again. `/clear` starts a new conversation under a new session id, so the mod lets its link go and asks again at the next turn start.

Every hook passes its event on, and a host that is down or refuses a call never fails a turn: a Codello host types the send into the terminal instead. Check it with `claude plugin validate plugin` and `claude plugin test plugin`.

## Handoff, resume & compact

Transfer context across a boundary — a new agent, a new session, or a fresh process under the *same* live session:

```
/codello:handoff            # write .claude/tmp/HANDOFF.md (add `quick` for the essentials)
/codello:resume [path]      # pick up from a handoff (default: .claude/tmp/HANDOFF.md)
/codello:compact [path]     # reset THIS live Codello session in place, reseeded from a handoff
/codello:fresh              # same swap, no handoff — the replacement reads this transcript
/codello:continue [id]      # after a /clear: find and pick up the conversation that ran here
```

`handoff` and `resume` are tool-agnostic — the handoff is a plain `HANDOFF.md` any AI coding agent can read, kept in the gitignored `.claude/tmp/` and treated as a one-shot baton (`resume` deletes a default handoff the moment it reads it).

`compact` is Codello-native: inside a Codello-owned session (a `codello claude` session, the web "new session" button, or a scheduled run) it writes a handoff and arms an **in-place process swap**. At the next idle boundary the old `claude` is killed and `claude /codello:resume <path>` takes its place under the same PTY — same session id, viewers, phone entry, terminal pane, and scrollback. It's `/compact`, but the reset is a real new process (a true near-zero context reset) and the client sees no reconnect, only new output. Reach for it when the context is *polluted*, not merely long.

Both `handoff` and `compact` take a **background inventory** first: every `Monitor` and background `Bash` task the session started and never saw finish, read out of the transcript with its command intact. The swap kills the outgoing `claude` with `killProcessTree`, so a monitor watching a deploy or a poll loop waiting on CI dies with it, and the fresh process has no way to learn it existed. The inventory goes into the handoff under `## Background Tasks` with a keep-or-drop call per task, and `resume` re-arms the keepers before it touches the work. Claude Code's own `/compact` leaves those processes running but stops delivering their notifications, which looks identical to nothing having happened.

`fresh` is the same swap with the handoff step deleted, for when the context is merely *expensive*: a session so large its cache has expired, where the work is fine and the only problem is the price of the next turn. The dying agent writes nothing — it arms the swap and stops — and the replacement is handed the id of the conversation it took over from, which it reads at fresh-context prices. A handoff is better context than a transcript, but writing one costs a turn in the most expensive session you have; `fresh` is the trade for when that turn is the thing you're avoiding.

`continue` is the same pickup, for when you've *already* cleared. Claude Code starts a brand-new conversation and a brand-new transcript on `/clear`, with nothing in either file pointing back at the one it replaced — the shared Codello session is the only surviving link, so the agent can't find the work on its own. `/codello:continue` asks Codello which conversations have run here, then reads the chosen one's opening ask and last turns. Run it bare and it picks; pass an id and it takes that one. It never reloads the whole conversation — that's `claude --resume`, and it's the cost you were escaping.

## Copy

```
/codello:copy                                   # copy what we just wrote
/codello:copy the release notes, as an email
```

The agent runs on your dev machine, but the clipboard it writes is the one on the device **viewing the session**. The agent writes plain markdown; the CLI converts it to email-ready HTML (Gmail's Arial 14px, real bullets and tables, monospace for commands), sends it down the session's own encrypted pipe, and a chip appears over your terminal. One tap on **Copy** puts it on your clipboard — both a rich and a plain flavor, so a paste into Gmail, Docs, or Slack keeps the formatting while a paste into a plain editor still reads.

Headings, bold/italic, inline and fenced code, nested bullet and numbered lists, pipe tables with column alignment, links, and horizontal rules all carry over. Converting in the CLI rather than the agent is what makes this one turn instead of two.

The tap is required: browsers only allow a clipboard write inside a real user gesture. The chip waits until you take it, so this works fine when your phone is in your pocket. Nothing viewing the session means nowhere for the chip to land — open it on your phone or in a browser first.

## Changing the plugin

Leave the version alone in a pull request: don't edit `version` in `plugin/.claude-plugin/plugin.json` or `.claude-plugin/marketplace.json`. The PR check fails a PR that changes it. After each push to `main` that changes `plugin/`, the **Set plugin version** workflow (`.github/workflows/set-version.yml`) raises the patch version in both files and pushes that commit, so two open PRs never claim the same number. Claude Code updates an installed plugin only when its version rises, so every merged change still gets one. For a minor or major version, push the version change straight to `main`; the workflow sees the version already moved and adds nothing. `node --test tests/*.test.mjs` runs the script's tests.
