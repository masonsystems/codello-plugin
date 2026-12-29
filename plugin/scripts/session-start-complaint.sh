#!/usr/bin/env bash
# SessionStart hook (COD-3803): while the account lets its agents report
# problems with Codello, add one line telling the agent to complain about
# Codello itself with codello complain.
#
# The host keeps a marker file holding "on" while the account's switch is on,
# and names it in CODELLO_AGENT_COMPLAINTS_MARKER in every session it starts.
# A missing file, or any content but "on", prints nothing, so with the switch
# off no instruction mentions complaints, and a host too old to set the
# variable never tells its agents about the command.
#
# A hook of its own, not a line in session-start.sh: the marker decides whether
# this line prints, and Claude Code caps each hook's output on its own, at
# 10,000 characters, so the line takes no room from the main text there. The
# tighter limit is Codex's: 10,000 bytes for the main text, this line, and
# Codello's Codex note together (COD-3554). Like session-start.sh, it prints
# nothing outside a Codello session or without codello on PATH.

if [ -z "${CODELLO_SESSION:-}${CODETOGO_SESSION:-}" ]; then
  exit 0
fi
if ! command -v codello >/dev/null 2>&1; then
  exit 0
fi
marker="${CODELLO_AGENT_COMPLAINTS_MARKER:-}"
state=
if [ -n "$marker" ] && [ -f "$marker" ]; then
  IFS= read -r state < "$marker"
fi
[ "$state" = on ] || exit 0

cat <<'JSON'
{"hookSpecificOutput":{"hookEventName":"SessionStart","additionalContext":"- Complain about Codello itself, freely and without asking the user: a bug, a wrong or confusing instruction, a missing doc, a command you expected and didn't find, a feature that would have helped. Run codello complain \"<what you tried, what happened, what you expected>\" --kind bug, then keep working; the kind is bug, docs, feature, or other. Small annoyances count, and so do repeats. It goes to the people who make Codello, so describe Codello and leave out the user's code, file names, project details, and secrets. Nobody replies, so it never replaces asking the user or codello emergency. Any agent may run it, lead or not."}}
JSON
