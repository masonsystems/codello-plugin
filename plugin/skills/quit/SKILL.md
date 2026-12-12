---
name: quit
description: "Run `codello quit` to end this session once the task succeeds, when the user's instruction ends with a quit clause such as \"reply and quit\" or \"quit when you're done\". Quit only on success; otherwise report and leave the session open. Also /codello:quit."
---

# Quit the session when the task succeeds

The user told you to do something and then quit. Do the thing, and if it fully succeeded, end the session so nothing is left for them to check.

The session closes at the end of your turn, after your final reply is written, so the user can still read that reply later from the recently-closed list or `codello history`.

## Only the session's lead agent runs this

If another agent spawned you — as a subagent, a Task delegate, or a teammate — this command is not yours to run. You share the lead agent's session, so it reports the user's whole session rather than your piece of the work, and it does that while the lead is still working.

Report your result to the agent that spawned you and let it decide what the session ended as. The host refuses a delegate's report with `You are a delegate agent (a subagent or teammate), not this session's lead.` If you see that line, hand your result back instead.

## The rule: quit only on success

"Quit" is conditional on the whole task working. Before you arm it, every one of these must be true:

- The task the user named is complete, not partially complete. A PR that is open but failing CI, a reply that bounced, a ticket you could not transition, a deploy that did not verify: none of these succeed.
- Every gate the task normally carries has run and passed. If the work is a code change, that includes tests, any review the repo or the user requires, and any repo-mandated checks. The quit does not waive them.
- Nothing needs the user. No **Blocker**, no **Decision needed**, no question you would otherwise have asked, and no **Follow-up** they would have to act on.
- No background work of yours still matters. Quitting kills the process tree, so a `Monitor`, a background `Bash`, or a subagent you are waiting on dies with it. If one still has to finish, you are not done.
- The user did not also ask a question in the same message. A question wants an answer they will read, so leave the session open.

If any of those fails, do not quit. Write the report you would normally write, with the failure at the top, and end the turn. A session left open on a failure is the feature working. A session that vanished after a failure is the user finding out days later.

## How to quit

Once the task has succeeded, run this as your **last tool call**, with `dangerouslyDisableSandbox: true` (the CLI talks to the local server on `127.0.0.1:3847`, which a sandboxed command cannot reach):

```bash
codello quit
```

Expect:

```
Session quit armed. The next time this session goes idle, it will close. To keep it open, run: codello quit --cancel
```

(Older CLIs print only the first sentence.)

Then write a one- or two-line final reply naming what was done and where it lives (the PR URL, the ticket, the message you sent), and end the turn. The close fires on the Stop hook, so your reply is recorded first and an in-flight turn is never cut off.

Nothing is armed until that line prints. If the command prints anything else, report exactly what it said and end the turn normally without quitting:

- `Not in a Codello session`: Codello did not spawn this PTY. Only a `codello claude` session, the web "new session" button, or a scheduled session can quit itself; a bare `claude` that Codello merely sees via hooks cannot.
- `Codello is not running on this host` (older CLIs print `Server not running`): Codello is down on this host, so there is nothing to close the session. Finish normally.

## Take a quit back

If you armed the quit and then find the task did not succeed, or something now needs the user, run this before your turn ends, also with `dangerouslyDisableSandbox: true`:

```bash
codello quit --cancel
```

It prints `Session quit canceled.` followed by why the session stays open, or `No quit was armed for this session; it stays open.` Either way the session stays open. Anything else means the quit is still armed, so report the line and tell the user the session will close when your turn ends: a host older than the CLI answers `Failed to cancel the session quit`, and a CLI older than `--cancel` answers `error: unknown option '--cancel'`.

A message the user sends after you armed the quit, or in the 10 seconds after it fired, already cancels it, so you need nothing for that. Answer the message. If the user still wants the session closed after your answer, run `codello quit` again.

## What the user sees

The session leaves every list as soon as your turn ends. No red dot, no push notification, no "waiting for you" state. For 10 seconds the terminal is still alive and Cmd-Shift-T (or the recently-closed list) brings it back intact; after that a reopen respawns the conversation with `--resume`. The transcript is never deleted.
