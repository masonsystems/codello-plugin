import type { EngineInterface, Register, Timer } from 'claude-code'

import type { BridgeLink, BridgeSend, BridgeSendStage, BridgeTurn } from '../../types'
import { EventQueue } from './event-queue'
import { followReply, type LiveReply } from './live-reply'
import { CHECK_MS, SETTLE_CHECKS, StoppedTeammates, WAKE_TEXT, configFiles, isNudgeOn } from './teammate-wake'
import {
  AMBIENT_SOCKET_RELATIVE,
  BRIDGE_ORIGIN,
  EVENTS_PATH,
  HELLO_PATH,
  INBOUND_PATH,
  POLL_WAIT_MS,
  parseHello,
  parseInbound,
  type DeliveryRoute,
  type DeliveryCause,
  type Hello,
  type InboundSend,
} from './wire'

// The codello-bridge mod (COD-1821). It carries Codello chat sends into the
// session without typing into the PTY, and tells the host when a turn starts
// and ends, when the conversation compacts, and when a usage window moves.
// While Claude writes a reply it also posts the text so far, which Chat view
// shows until the finished message lands (COD-3725). The transcript stays
// chat's source of truth; this mod forwards no rows.
//
// Claude Code loads one module per plugin and takes one hook per event from it,
// so these hooks also wake stopped teammates (teammate-wake.ts), which uses no
// host link and works with the bridge off.
//
// It must never block or fail a turn: every hook calls `next(e)`, and every
// transport error is swallowed.
//
// A session Codello started reads the host's address from the environment. A
// session it did not start (the Claude Desktop app, a `claude` in a terminal,
// the editor extension) carries no such variables, so the mod looks for a
// running host on the machine instead, at the discovery socket under the
// Codello config directory (COD-2362). With no host there the mod makes no
// calls at all beyond that one, which fails at once because the socket file
// does not exist.

const LINK = { plugin: 'codello', key: 'link' } as const
const TURN = { plugin: 'codello', key: 'turn' } as const
const IDLE: BridgeTurn = { isRunning: false, held: [] }

// Bounds what a host that is down can cost: older events fall off the front.
const MAX_QUEUE = 2_000
const MAX_BATCH = 200
const MAX_BACKOFF_MS = 5_000
// A hello runs inside session.start and turn.start, which the user's turn
// waits on. The socket is local, so a host that is up answers in
// milliseconds; one whose event loop is wedged accepts the connection and
// never answers, and a hook's clock stops while a `$` call is in flight, so
// nothing else bounds the wait.
const HELLO_TIMEOUT_MS = 1_500
// How long a post may go unanswered. Claude Code waits for an open request
// before a `claude -p` exits, and gives one 30 seconds unless told otherwise.
// An event stays queued for the next post, and the host drops a second copy.
// Live text gets less, so it moves again soon; the next post carries all of it.
const EVENTS_TIMEOUT_MS = 5_000
const REPLY_TIMEOUT_MS = 2_000

// `undefined` until this load's session.start has looked; `null` when no host
// was configured, which turns every emit into nothing.
let link: BridgeLink | null | undefined
const queue = new EventQueue(MAX_QUEUE, MAX_BATCH)
// The loop that is posting events, if any, and whether its post in flight
// carries live text and nothing else.
let posting: { isReplyOnly: boolean } | null = null
let seq = 0
// A fresh id per module load, so the host can see a hot reload in the stream.
const loadId = crypto.randomUUID()
// The main loop's turn, mirrored into session state on every change so a hot
// reload takes it up. Routing reads this copy synchronously: an await between
// reading the turn and acting on it would let the turn end in between.
let turn: BridgeTurn = IDLE
// The state writes, one after another, so the last one written is the last
// one made; each change is awaited before anything that depends on it runs.
let written: Promise<void> = Promise.resolve()
// The one loop that delivers sends whose turn has ended.
let isDeliveringDue = false
// Where to look for a running host, or `null` when this session never looks:
// Codello started it, or no config directory could be determined.
let discoverySocket: string | null = null
// Set by a 403: this host will not take this session, now or later.
let isDiscoveryRefused = false
// The turn an earlier load left, read at session.start and taken up when the
// link is in hand, which for a discovered link may be a later turn.
let kept: BridgeTurn = IDLE
// This session's `isInteractive`, so a `session-start` emitted after a later
// discovery carries the same value the one at session.start would have.
let startIsInteractive = false

// The teammate wake's state. `isSpawned`: Codello started this session.
const teammates = new StoppedTeammates()
let isSpawned = false
let teammateTimer: Timer | undefined
let isCheckingTeammates = false
let teammateChecksLeft = 0

function emit($: EngineInterface, kind: string, fields: Record<string, unknown>): void {
  if (link === null) return
  seq += 1
  queue.push({ ...fields, seq, loadId, at: Date.now(), kind })
  void drain($)
}

// The reply so far replaces the one still waiting to be sent, so a host that is
// down or slow holds one of them, never a backlog ahead of the turn events.
function emitReply($: EngineInterface, reply: LiveReply): void {
  const latest = reply.take()
  if (latest === null) return
  seq += 1
  queue.pushLatest({ ...latest, seq, loadId, at: Date.now(), kind: 'reply-text' })
  void drain($)
}

function headers(target: BridgeLink): Record<string, string> {
  return { authorization: `Bearer ${target.token}`, 'content-type': 'application/json' }
}

// One POST in flight at a time, so the host receives events in emit order.
// A failed POST keeps the queue; the next emit or poll retries it.
//
// The one exception: an event doesn't wait for a post that carries live text
// and nothing else. A second loop takes over and sends that text again ahead of
// the event, because the text is still in the queue. The host drops whichever
// copy comes second by its number, so it still sees everything once, in order.
async function drain($: EngineInterface): Promise<void> {
  if (!link || (posting !== null && !(posting.isReplyOnly && queue.hasMoreThan('reply-text')))) return
  const mine = { isReplyOnly: false }
  posting = mine
  try {
    while (posting === mine && queue.size > 0 && link) {
      const batch = queue.batch()
      mine.isReplyOnly = !queue.hasMoreThan('reply-text')
      const res = await $.http.fetch(BRIDGE_ORIGIN + EVENTS_PATH, {
        method: 'POST',
        socketPath: link.socketPath,
        headers: headers(link),
        body: JSON.stringify({ events: batch }),
        timeoutMs: mine.isReplyOnly ? REPLY_TIMEOUT_MS : EVENTS_TIMEOUT_MS,
      })
      if (!res.ok) return
      queue.acknowledge(batch)
    }
  } catch {
    // The host is away; the queue keeps what it did not take.
  } finally {
    if (posting === mine) posting = null
  }
}

function wait($: EngineInterface, ms: number): Promise<void> {
  return new Promise(resolve => {
    $.clock.after(ms, resolve)
  })
}

// The module's copy changes at once; the returned write lands after every
// earlier one. A write that fails leaves the copy in state behind, which a
// reload would read, so nothing here depends on it succeeding.
function setTurn($: EngineInterface, next: BridgeTurn): Promise<void> {
  turn = next
  written = written.then(
    () => $.state.set(TURN, next).then(() => undefined),
    () => undefined,
  )
  return written.catch(() => undefined)
}

function restage($: EngineInterface, ids: readonly string[], stage: BridgeSendStage): Promise<void> {
  return setTurn($, { ...turn, held: turn.held.map(send => (ids.includes(send.id) ? { ...send, stage } : send)) })
}

// The send's delivery has an outcome, so a reload has nothing left to do for it.
function settle($: EngineInterface, id: string): Promise<void> {
  return setTurn($, { ...turn, held: turn.held.filter(send => send.id !== id) })
}

function report($: EngineInterface, id: string, via: DeliveryRoute, fields: Record<string, unknown>): void {
  emit($, 'delivery', { id, via, ...fields })
}

// A slash command only when the name is one the session has: `/tmp/x fails`
// is text. `$.prompt.submit` refuses any text that starts with `/`, so such
// text fails its delivery and the host types it into the PTY instead.
async function commandOf($: EngineInterface, text: string): Promise<{ name: string; args: string } | undefined> {
  const match = /^\/(\S+)(?:\s+([\s\S]*))?$/.exec(text)
  const name = match?.[1]
  if (name === undefined) return undefined
  const known = await $.command.list()
  return known.some(command => command.name === name) ? { name, args: match?.[2] ?? '' } : undefined
}

async function runCommand($: EngineInterface, send: { id: string; text: string }, cause?: DeliveryCause): Promise<void> {
  try {
    const command = await commandOf($, send.text)
    if (!command) throw new Error('not a command this session has')
    await $.command.run({ command: command.name, args: command.args })
    report($, send.id, 'command', { ok: true, cause })
  } catch (err) {
    report($, send.id, 'command', { ok: false, cause, error: String(err) })
  }
}

async function submitSend($: EngineInterface, send: { id: string; text: string }, cause?: DeliveryCause): Promise<void> {
  try {
    const entered = await $.prompt.submit({ text: send.text, asUser: true })
    report($, send.id, 'submit', { ok: entered.drop === undefined, cause, drop: entered.drop })
  } catch (err) {
    report($, send.id, 'submit', { ok: false, cause, error: String(err) })
  }
}

async function appendSend($: EngineInterface, send: { id: string; text: string }, cause: DeliveryCause): Promise<void> {
  try {
    const stored = await $.session.append({
      message: { type: 'user', content: [{ type: 'text', text: send.text }] },
    })
    report($, send.id, 'append', { ok: stored.deny === undefined, cause, deny: stored.deny })
  } catch (err) {
    report($, send.id, 'append', { ok: false, cause, error: String(err) })
  }
}

// Mid-turn sends are held, never appended on arrival: a row appended while
// the turn's last request is in flight is read by no request of that turn
// (measured in COD-1818), and it stays in the conversation, so submitting it
// again would put the words in front of the model twice. A held text send is
// appended from inside the next main tool call's hook, which the loop waits
// on before it stores the tool's result and builds the next request, so that
// request carries it. A turn that ends with sends still held submits each as
// a turn of its own; nothing was appended, so the model reads each send once.
// A command is never appended; a held one runs when the turn ends.
//
// After an interrupt the person is back at the prompt, so nothing held starts
// a turn: a text send is appended as a row the next turn reads, and a command
// is not run. The command is reported undelivered with the cause `aborted`,
// which the host shows as not sent rather than typing it.
//
// A held send stays in session state until its delivery has an outcome, so a
// reload or a respawned worker never drops one; see BridgeSendStage.
async function deliver($: EngineInterface, inbound: InboundSend): Promise<void> {
  let isCommand: boolean
  try {
    isCommand = (await commandOf($, inbound.text)) !== undefined
  } catch (err) {
    report($, inbound.id, 'submit', { ok: false, error: String(err) })
    return
  }
  // Read and written with no await between, so a turn edge cannot fall in
  // the gap. Behind sends still waiting on an ended turn, a new send waits
  // its own turn too, so sends reach the model in the order they came.
  if (turn.isRunning || turn.held.length > 0) {
    const stage: BridgeSendStage = turn.isRunning ? 'held' : 'due'
    await setTurn($, { ...turn, held: [...turn.held, { id: inbound.id, text: inbound.text, isCommand, stage }] })
    report($, inbound.id, 'hold', { ok: true })
    if (stage === 'due') void deliverDue($)
    return
  }
  await (isCommand ? runCommand($, inbound) : submitSend($, inbound))
}

async function deliverOne($: EngineInterface, send: BridgeSend): Promise<void> {
  if (send.isCommand) {
    if (send.isAfterAbort) report($, send.id, 'command', { ok: false, cause: 'aborted', error: 'the turn it waited on was interrupted' })
    else await runCommand($, send, 'held')
  } else if (send.isAfterAbort) {
    await appendSend($, send, 'aborted')
  } else {
    await submitSend($, send, 'held')
  }
}

// Delivers the sends whose turn ended, oldest first, one at a time. A
// submitted send starts a turn; the rest wait for that turn to end.
async function deliverDue($: EngineInterface): Promise<void> {
  if (isDeliveringDue) return
  isDeliveringDue = true
  try {
    for (;;) {
      if (turn.isRunning) return
      const next = turn.held.find(send => send.stage === 'due')
      if (next === undefined) return
      await restage($, [next.id], 'sending')
      await deliverOne($, next)
      await settle($, next.id)
    }
  } finally {
    isDeliveringDue = false
  }
}

// A load that starts with sends the last load left: one whose delivery had
// started may already be in, so it is reported and never sent again; the
// rest keep their places. A state written by an older build has no stages,
// and every send in it was still waiting.
async function takeUpTurn($: EngineInterface, kept: BridgeTurn): Promise<void> {
  const held = kept.held.map(send => ({ ...send, stage: send.stage ?? 'held' }))
  for (const send of held) {
    if (send.stage !== 'sending') continue
    report($, send.id, send.isCommand ? 'command' : 'submit', {
      ok: false,
      cause: 'reloaded',
      error: 'the mod reloaded while delivering it',
    })
  }
  await setTurn($, { isRunning: kept.isRunning, held: held.filter(send => send.stage !== 'sending') })
}

// The inbound half: one long poll at a time. The host answers as soon as a
// send is waiting, or empty after POLL_WAIT_MS. A hot reload drops this
// environment, and with it the loop; the new load's session.start starts
// another, and the host answers the superseded poll with 409.
async function pollLoop($: EngineInterface, initial: BridgeLink): Promise<void> {
  let target = initial
  let backoffMs = 250
  for (;;) {
    // The link moved on without this loop (a `/clear` let it go and the next
    // turn start found a new one): that connect started its own loop, and
    // two loops asking the discovery socket would mint two links.
    if (link !== target) return
    try {
      const res = await $.http.fetch(`${BRIDGE_ORIGIN}${INBOUND_PATH}?loadId=${loadId}&waitMs=${POLL_WAIT_MS}`, {
        socketPath: target.socketPath,
        headers: headers(target),
      })
      if (res.status === 409) return
      if (!res.ok) throw new Error(`poll ${res.status}`)
      backoffMs = 250
      for (const send of parseInbound(res.text)) await deliver($, send)
      void drain($)
    } catch {
      await wait($, backoffMs)
      const isAtMaxBackoff = backoffMs >= MAX_BACKOFF_MS
      backoffMs = Math.min(backoffMs * 2, MAX_BACKOFF_MS)
      if (!isAtMaxBackoff || target.isAmbient !== true) continue
      // A host that restarts sweeps every per-session socket directory, so a
      // discovered link is dead for good and no variable will bring a new
      // one: asking the discovery socket again is the only way back. Only a
      // discovered link does this, and only once the backoff has topped out,
      // so a host that is merely slow is not asked for a second link.
      const found = await hello($)
      if (found) {
        target = found
        link = found
        await $.state.set(LINK, found).catch(() => undefined)
        backoffMs = 250
        continue
      }
      // Refused for good: this session has no host, and nothing left to poll.
      if (isDiscoveryRefused) {
        link = null
        await $.state.set(LINK, null).catch(() => undefined)
        return
      }
    }
  }
}

// Where the Codello host keeps its sockets: the variable Codello sets, the
// name it had before the rename, else the default under the home directory.
async function configDirOf($: EngineInterface): Promise<string | undefined> {
  const configured = (await $.env.get('CODELLO_CONFIG_DIR')) || (await $.env.get('CODETOGO_CONFIG_DIR'))
  if (configured) return configured
  const home = await $.env.get('HOME')
  return home ? `${home}/.codetogo` : undefined
}

// Asks a host that may be running for a link of this session's own. The
// discovery socket takes no token: anyone who can open it is already on the
// machine as this user, and the token it hands back is what the per-session
// socket checks from then on.
//
// A 403 means the host refuses this session for good, most often because it
// is one the host already owns through the environment. Anything else, a
// malformed answer, or a throw (the usual case, since with no host running
// the socket file does not exist) means no link for now.
async function hello($: EngineInterface): Promise<BridgeLink | null> {
  if (discoverySocket === null || isDiscoveryRefused) return null
  try {
    const body: Hello = {
      sessionId: await $.session.id(),
      cwd: await $.session.cwd(),
      isInteractive: startIsInteractive,
      loadId,
    }
    const res = await Promise.race([
      $.http.fetch(BRIDGE_ORIGIN + HELLO_PATH, {
        method: 'POST',
        socketPath: discoverySocket,
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      }),
      // A host that does not answer in time is treated as not there; the
      // next turn start asks again. The fetch itself is left to finish.
      wait($, HELLO_TIMEOUT_MS).then(() => null),
    ])
    if (res === null) return null
    if (res.status === 403) {
      isDiscoveryRefused = true
      return null
    }
    if (!res.ok) return null
    const answer = parseHello(res.text)
    return answer === null ? null : { ...answer, isAmbient: true }
  } catch {
    return null
  }
}

// Takes up the link: keeps it where a hot reload reads it, tells the host the
// session is here, takes up whatever an earlier load left undelivered, and
// starts the inbound poll. The loops start from a timer so the hook that
// called this, which the first prompt waits on, returns at once.
//
// A `claude -p` that Codello started gets no poll: Claude Code waits for an
// open request before it exits, and the host holds a poll for 20 seconds
// (COD-3736). The host then types a chat message into the terminal, as it does
// for any session whose mod isn't polling. A discovered session has no terminal
// to type into, so it polls even when it isn't interactive, as the desktop
// app's sessions aren't.
async function connect($: EngineInterface, found: BridgeLink): Promise<void> {
  link = found
  // An environment link was written by resolveLink, before `next(e)`; a
  // discovered one is written here, in the same place a reload reads it from.
  if (found.isAmbient === true) await $.state.set(LINK, found).catch(() => undefined)
  emit($, 'session-start', { isInteractive: startIsInteractive })
  await takeUpTurn($, kept)
  kept = IDLE
  $.clock.after(0, () => {
    if (startIsInteractive || found.isAmbient === true) void pollLoop($, found)
    void deliverDue($)
  })
}

// Reads the host's address from the environment on a cold start, then unsets
// both variables so no Bash child inherits them. A hot reload finds them gone
// and takes the link the first load kept in session state.
//
// A background session (`claude --bg`, `/background`) takes neither. It gets
// the environment of whatever started Claude Code's shared background service,
// so a link there belongs to another session, and what this one wrote would
// show in that session's chat (COD-3745). Only a link it was handed at the
// discovery socket is its own.
async function resolveLink($: EngineInterface): Promise<BridgeLink | null> {
  const isBackground = (await $.env.get('CLAUDE_CODE_SESSION_KIND')) === 'bg'
  const socketPath = await $.env.get('CODELLO_BRIDGE_SOCKET')
  const token = await $.env.get('CODELLO_BRIDGE_TOKEN')
  if (socketPath && token) {
    const found: BridgeLink = { socketPath, token }
    if (!isBackground) await $.state.set(LINK, found)
    // Best effort: a refused unset leaves a variable inherited, not the link down.
    await $.env.set('CODELLO_BRIDGE_TOKEN', undefined).catch(() => undefined)
    await $.env.set('CODELLO_BRIDGE_SOCKET', undefined).catch(() => undefined)
    if (!isBackground) return found
  }
  const kept = (await $.state.get(LINK)).value ?? null
  return isBackground && kept?.isAmbient !== true ? null : kept
}

// Checks the teammates once a second, until no stopped one has work to wait for.
function watchTeammates($: EngineInterface): void {
  if (!isSpawned) return
  teammateChecksLeft = SETTLE_CHECKS
  teammateTimer ??= $.clock.every(CHECK_MS, () => {
    if (isCheckingTeammates) return
    isCheckingTeammates = true
    teammateChecksLeft -= 1
    void wakeTeammates($)
      .catch(() => undefined)
      .finally(() => {
        isCheckingTeammates = false
        if (teammateChecksLeft > 0 || !teammates.isEmpty) return
        teammateTimer?.cancel()
        teammateTimer = undefined
      })
  })
}

async function wakeTeammates($: EngineInterface): Promise<void> {
  const due = teammates.read(await $.agent.list())
  if (due.length === 0 || !(await mayWakeTeammates($))) return
  for (const agentId of due) {
    if (teammates.takeDue(agentId)) await $.session.send({ to: { agentId }, text: WAKE_TEXT }).catch(() => undefined)
  }
}

// Read at each wake, so a change to the setting applies at once.
async function mayWakeTeammates($: EngineInterface): Promise<boolean> {
  const configured = (await $.env.get('CODELLO_CONFIG_DIR')) || (await $.env.get('CODETOGO_CONFIG_DIR'))
  for (const file of configFiles(configured, await $.env.get('HOME'))) {
    const text = await $.fs.read(file).catch(() => undefined)
    if (text !== undefined) return isNudgeOn(text)
  }
  return false
}

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    startIsInteractive = e.isInteractive
    try {
      link = await resolveLink($)
      // A hot reload takes up the turn the last load left, held sends included.
      kept = (await $.state.get(TURN)).value ?? IDLE
      // A session Codello spawned takes its link from the environment or not
      // at all: it is one the host already owns, and the variables are gone
      // only because the first load unset them, which a hot reload covers
      // through the link in session state. Where to look is settled on every
      // load, link in hand or not, so a reload that takes up a discovered
      // link can still ask again when that link dies.
      isSpawned = Boolean((await $.env.get('CODELLO_SESSION')) || (await $.env.get('CODETOGO_SESSION')))
      const configDir = isSpawned ? undefined : await configDirOf($)
      discoverySocket = configDir === undefined ? null : `${configDir}/${AMBIENT_SOCKET_RELATIVE}`
      if (link === null) link = await hello($)
    } catch {
      link = null
    }
    const started = await next(e)
    // On every load: a teammate already stopped when a hot reload starts this
    // state over is picked up again.
    watchTeammates($)
    if (link) await connect($, link)
    return started
  })

  on('session.end', async ($, e, next) => {
    emit($, 'session-end', { reason: e.reason })
    // `/clear` ends the conversation but keeps the process, under a new
    // session id, and raises no session.start. The host drops the row for the
    // old id on this event, so a discovered link is dead from here: let it
    // go, and the next turn start says hello for the new id. A spawned
    // session keeps its link, which names its PTY rather than a conversation.
    if (e.reason === 'clear' && link?.isAmbient === true) {
      link = null
      await $.state.set(LINK, null).catch(() => undefined)
    }
    return next(e)
  })

  // Main loop only. A subagent's or teammate's run raises turn.start too, with
  // its `agentId`; marking the main loop running for it would hold every later
  // send, since only the main loop's turn.complete releases them.
  on('turn.start', async ($, e, next) => {
    if (e.agentId !== undefined) {
      teammates.turnStarted(e.agentId)
      return next(e)
    }
    // A host that starts after this session did is found here: one hello per
    // turn, before the turn is marked running, so the connect below takes up
    // an idle turn and this turn's turn-start still reaches the host.
    if (link === null) {
      const found = await hello($)
      if (found) await connect($, found)
    }
    await setTurn($, { ...turn, isRunning: true })
    emit($, 'turn-start', { turnId: e.turnId })
    return next(e)
  })

  // The reply as Claude writes it. Every chunk is passed on as it came, and
  // nothing here awaits the host. Only the main loop's, and only in a session
  // Codello started, whose Chat view otherwise reads this text off the screen.
  on('turn.step', async function* ($, e, next) {
    if (e.agentId !== undefined || !link || !isSpawned) return yield* next(e)
    const live = followReply(`${e.turnId}:${e.index}`, {
      after: (ms, then) => void $.clock.after(ms, then),
      post: reply => emitReply($, reply),
    })
    try {
      const stream = next(e)
      for await (const chunk of stream) {
        live.add(chunk)
        yield chunk
      }
      return await stream.result
    } finally {
      live.end()
    }
  })

  // The one place a held text send is appended: the loop waits on this hook
  // before it stores the tool's result and builds the next request.
  on('tool.call', async ($, e, next) => {
    if (e.agentId !== undefined) teammates.toolCalled(e.agentId, e.tool)
    const result = await next(e)
    const texts = e.agentId === undefined ? turn.held.filter(send => send.stage === 'held' && !send.isCommand) : []
    if (texts.length > 0) {
      await restage($, texts.map(send => send.id), 'sending')
      for (const send of texts) {
        await appendSend($, send, 'tool-call')
        await settle($, send.id)
      }
    }
    return result
  })

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    if (e.agentId !== undefined) {
      teammates.turnEnded(e.agentId, e.isAborted)
      watchTeammates($)
    }
    if (e.agentId === undefined) {
      // Marked due with no await between, so a send routed after this waits
      // behind them. The deliveries run from a timer, after this hook returns.
      await setTurn($, {
        isRunning: false,
        held: turn.held.map(send => (send.stage === 'held' ? { ...send, stage: 'due', isAfterAbort: e.isAborted } : send)),
      })
      $.clock.after(0, () => void deliverDue($))
      emit($, 'turn-complete', { turnId: e.turnId, reason: e.reason, isAborted: e.isAborted })
    }
    return done
  })

  // Compaction rewrites the conversation without appending its rows
  // (measured in COD-1818), so the host learns of it here and rereads the
  // transcript.
  on('session.compact', async ($, e, next) => {
    const compacted = await next(e)
    if (e.agentId === undefined && compacted.skip === undefined) {
      emit($, 'compacted', { trigger: e.trigger })
    }
    return compacted
  })

  on('session.measure', async ($, e, next) => {
    if (e.changed.includes('rateLimits')) {
      emit($, 'measure', {
        rateLimits: e.rateLimits.map(window => ({
          kind: window.kind,
          percentUsed: window.percentUsed,
          resetsAt: window.resetsAt,
        })),
      })
    }
    return next(e)
  })
}
