---
name: card
description: "Post one finished result as a card with `codello card completed` when something the user asked for is done, or a question they asked is answered, and the session goes on to other work, so the result isn't lost in the chat. Also `codello card info` for a fact they will look for later, and `codello card progress` for long work. The user reads cards in the Inbox without opening the chat, so each one restates the question or task and holds the whole answer. A card asks for nothing, sends no push, and sets no status. Needs a `codello` CLI with the `card` command. Also /codello:card."
---

# Give one result its own card

In a session that handles several things, a result scrolls away as soon as the next subject starts. A card keeps it. The user reads it in the Inbox's **Results** view, beside cards from every other session, and above the message box in this one.

```bash
codello card completed "The June invoice was paid twice" \
  --about "You asked why the June total looked high" \
  -m "Both charges are from June 3, for the same invoice. [The refund request](https://example.com/r/1) is filed, and the vendor answers within 5 days."
```

Run it with `dangerouslyDisableSandbox: true`. It prints the card's id.

## When to post one

| What happened | Command |
|---|---|
| Something the user asked for is finished, or a question they asked is answered, and the session goes on | `codello card completed` |
| A fact the user will look for later, such as where something is kept or how to do it again | `codello card info` |
| Work that runs long enough for the user to wonder how it is going | `codello card progress --percent <n>` |

Do not post one for:

- A step, a routine check, or anything the user did not ask for and would not look for.
- The result of the whole session. Run `codello done` for that (`/codello:done`), with no card right before it.
- Anything the user has to do, decide, or approve. The three kinds above ask for nothing and send no push, so use `codello decide`, `codello ask`, or `codello task`. `codello card decide` is the same command as `codello decide`, with the same push, but an older CLI doesn't have it.

A short answer the user is plainly reading along with needs no card, unless they will want it later.

## Write it for someone who has not read the chat

The user may read the card days later, in a list with cards from other sessions.

- **Title:** what happened or what is true, at most 120 characters. "The June invoice was paid twice", not "Invoice checked".
- **`--about`:** the question or task, restated in one line as the user would recognize it, at most 300 characters. "You asked why the June total looked high."
- **`-m`:** everything they need, in Markdown, at most 4,000 characters: the answer, what it means for them, and a link to each page, pull request, or ticket it names. Put the answer itself here, not a pointer to it.
- Never write "as above", "the fix", "see my reply", or a name only this chat explains.

For text with quotes, backticks, or several lines, read it from standard input:

```bash
codello card info "How to rotate the signing key" --about "You asked how to replace the key when it expires" -m - <<'EOF'
1. Open [the key page](https://example.com/keys).
2. Select **Rotate**.
EOF
```

## Update a card instead of posting another

```bash
codello card progress "Importing the photos" --about "Move the 2019 photos to the new library" --percent 40 -m "4,000 of 10,000 are in."
codello card progress --id <id> --percent 70 -m "7,000 of 10,000 are in."
codello card completed "The 2019 photos are in the new library" --id <id> -m "All 10,000 are in, and the old library is unchanged."
```

An update keeps every part you leave out. Always end a progress card: turn it into the result with `card completed --id`, or say in it what stopped the work. The result needs a new title and `-m`, and the host refuses it without them, because "Importing the photos" doesn't say they are in. If a result changes, update its card. `codello card list` prints this session's cards with their ids, and `codello card withdraw <id>` takes one back.

A session can post 6 new cards an hour; updates don't count. If the host refuses one, put the results together on one card or update one you have.

## What a card does not do

It sends no push, sets no status, and doesn't hold up `codello done`. Report the session as you would without it: if the turn ends on something the user must read or do, set waiting or ask with the one command that fits (`/codello:waiting`).

The user clears a card when they have read it. Cards stay when the session closes, for 14 days.

## Only the session's lead agent runs this

If another agent spawned you, as a subagent or a teammate, report your result to that agent and let it decide what gets a card.

## If it fails

- `unknown command 'card'`, or `This Codello server does not support `codello card` yet`: the CLI or the host is older than cards. Put the result in your reply and go on.
- A message about a missing title, `--about`, or `-m`: add the part it names.
