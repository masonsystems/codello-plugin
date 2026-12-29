import { expect, mock, test } from 'claude-code/testing'
import type { HttpInit, On, TurnStepChunk } from 'claude-code'

import { LIVE_REPLY_MAX_CHARS, LiveReply, followReply, liveReplyIntervalMs } from './live-reply'

const SOCKET = '/tmp/codello-bridge-test/bridge.sock'
const LINKED = { CODELLO_BRIDGE_SOCKET: SOCKET, CODELLO_BRIDGE_TOKEN: 'test-token', CODELLO_SESSION: 'sess-1' }
const START = { cwd: '/w', surface: 'terminal', isInteractive: true } as const
const COMPLETE = { answer: 'done', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer' } as const
const STEP = { turnId: 't1', index: 0, model: 'm', messageCount: 1 } as const

const text = (value: string, index = 0): TurnStepChunk => ({ kind: 'text', index, text: value })
const engine = (ref: number): TurnStepChunk => ({ kind: 'engine', ref })

interface Clock {
  sleep: (ms: number) => Promise<void>
}

// The model's reply, `gapMs` between pieces. A thrown Error ends the stream.
function model(on: On, clock: Clock, pieces: readonly (TurnStepChunk | Error)[], gapMs = 100): void {
  on('turn.step', async function* ($, e) {
    for (const piece of pieces) {
      await clock.sleep(gapMs)
      if (piece instanceof Error) throw piece
      yield piece
    }
    return { turnId: e.turnId, index: e.index, answer: 'whole', toolUses: [], stopReason: 'end_turn', usage: null }
  })
}

interface Posted {
  kind: string
  seq: number
  key?: string
  text?: string
  isDone?: boolean
}

// The host's socket. `answer` settles each event post; one that never does is a
// host that took the connection and hung.
function host(on: On, answer: (batch: Posted[]) => Promise<number> = async () => 200, clock?: Clock): { batches: Posted[][]; replies: () => Posted[] } {
  const batches: Posted[][] = []
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('env.set', () => ({ value: undefined }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('session.measure', ($, e) => ({ changed: e.changed }))
  on('http.fetch', async ($, e) => {
    const init: HttpInit | undefined = e.init
    if (e.url.includes('/v1/inbound')) return { value: { status: 409, ok: false, headers: {}, text: '' } }
    if (e.url.endsWith('/v1/events')) {
      const batch = (JSON.parse(String(init?.body)) as { events: Posted[] }).events
      batches.push(batch)
      // The engine gives up on a request that names a timeout.
      const limit = init?.timeoutMs
      const status = await (clock && limit !== undefined ? Promise.race([answer(batch), clock.sleep(limit).then(() => 0)]) : answer(batch))
      return { value: { status, ok: status === 200, headers: {}, text: '{}' } }
    }
    return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
  })
  return { batches, replies: () => batches.flat().filter(event => event.kind === 'reply-text') }
}

test('a retry starts over under a new key when the block index resets', () => {
  const reply = new LiveReply('t1:0')
  reply.add(engine(1))
  reply.add(text('The first att'))
  expect(reply.take()).toEqual({ key: 't1:0:1', text: 'The first att', isDone: false })
  // An engine chunk alone could introduce a citation. Ending the reply
  // here would start the host's timer while Claude is still writing.
  expect(reply.add(engine(2))).toBe(null)
  expect(reply.take()).toBe(null)
  // The second attempt reuses block index 0.
  expect(reply.add(engine(3))).toBe(null)
  reply.add(text('The '))
  reply.add(text('second'))
  expect(reply.take()).toEqual({ key: 't1:0:2', text: 'The second', isDone: false })
  expect(reply.take()).toBe(null)
  // The step ended with the block open, as an interrupt leaves it.
  expect(reply.end()).toBe(true)
  expect(reply.take()).toEqual({ key: 't1:0:2', text: 'The second', isDone: true })
  expect(reply.end()).toBe(false)
})

test('an empty first block still identifies a retry', () => {
  const reply = new LiveReply('t1:0')
  reply.add(text('old', 0))
  reply.take()
  reply.add(engine(1))
  reply.add(text('', 0))
  reply.add(engine(2))
  reply.add(text('new', 1))
  expect(reply.take()).toEqual({ key: 't1:0:2', text: 'new', isDone: false })
})

test('citations keep earlier text and the same key across adjacent blocks', () => {
  const reply = new LiveReply('t1:0')
  reply.add(text('First. ', 0))
  const key = reply.take()?.key
  for (const index of [1, 2]) {
    reply.add(engine(index))
    expect(reply.take()).toBe(null)
    reply.add(engine(index + 10))
    reply.add(text('', index))
    reply.add(text('More. ', index))
    expect(reply.take()).toEqual({ key, text: 'First. ' + 'More. '.repeat(index), isDone: false })
  }
  reply.end()
  expect(reply.take()).toEqual({ key, text: 'First. More. More. ', isDone: true })
})

test('a retry after a citation discards the previous attempt, even at the cap', () => {
  const reply = new LiveReply('t1:0')
  reply.add(text('a'.repeat(LIVE_REPLY_MAX_CHARS)))
  reply.add(engine(1))
  reply.add(text('b', 1))
  reply.add(engine(2))
  reply.add(text('Retry', 0))
  reply.add(engine(3))
  expect(reply.end()).toBe(true)
  expect(reply.take()).toEqual({ key: 't1:0:2', text: 'Retry', isDone: true })
})

test('a tool or thinking separates replies even when the next index increases', () => {
  const reply = new LiveReply('t1:0')
  reply.add(text('Before'))
  reply.add(engine(1))
  reply.add({ kind: 'thinking', index: 1, text: 'hmm' })
  reply.add(text('After thinking', 2))
  expect(reply.take()).toEqual({ key: 't1:0:2', text: 'After thinking', isDone: false })
  reply.add({ kind: 'tool', index: 3, id: 'u1', name: 'Bash' })
  reply.add(engine(2))
  reply.add(text('After tool', 4))
  expect(reply.take()).toEqual({ key: 't1:0:3', text: 'After tool', isDone: false })
})

test('the limit applies to the whole cited reply', () => {
  const reply = new LiveReply('t1:0')
  const prefix = 'a'.repeat(LIVE_REPLY_MAX_CHARS - 1)
  reply.add(text(prefix))
  reply.add(engine(1))
  reply.add(text('bc', 1))
  expect(reply.take()?.text).toBe(prefix + 'b')
  reply.add(engine(2))
  expect(reply.add(text('d', 2))).toBe(null)
  expect(reply.length).toBe(LIVE_REPLY_MAX_CHARS)
})

test('thinking, tool calls, and empty text are not the reply', () => {
  const reply = new LiveReply('t1:0')
  const others: TurnStepChunk[] = [
    { kind: 'thinking', index: 0, text: 'hmm' },
    { kind: 'tool', index: 1, id: 'u1', name: 'Bash' },
    { kind: 'input', index: 1, json: '{' },
    text(''),
  ]
  expect(others.map(chunk => reply.add(chunk))).toEqual([null, null, null, null])
  expect(reply.take()).toBe(null)
})

test('a reply past the cap keeps its first characters and stops asking to be posted', () => {
  const reply = new LiveReply('t1:0')
  expect(reply.add(text('a'.repeat(LIVE_REPLY_MAX_CHARS - 1)))).toBe('grew')
  expect(reply.add(text('bcd'))).toBe('grew')
  expect(reply.length).toBe(LIVE_REPLY_MAX_CHARS)
  expect(reply.take()?.text.endsWith('ab')).toBe(true)
  expect(reply.add(text('e'))).toBe(null)
  expect(reply.take()).toBe(null)
})

test('a longer reply posts less often', () => {
  expect([4_000, 4_001, 16_001].map(liveReplyIntervalMs)).toEqual([300, 600, 1_200])
})

test('the reply so far is posted as it grows, and every chunk and the result pass through unchanged', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  const { batches, replies } = host(on)
  const pieces = [text('one '), text('two '), text('three '), text('four '), text('five ')]
  model(on, clock, pieces)
  await $.session.start(START)
  await $.turn.start({ text: 'hi', turnId: 't1' })

  const seen: TurnStepChunk[] = []
  // The generator's own return value is the step's result.
  const reading = (async () => {
    const stream = $.turn.step(STEP)
    let read = await stream.next()
    for (; !read.done; read = await stream.next()) seen.push(read.value)
    return read.value
  })()
  await clock.advance(700)
  const result = await reading
  await $.turn.complete(COMPLETE)
  await clock.advance(10)

  expect(seen).toEqual(pieces)
  expect(result).toEqual({ turnId: 't1', index: 0, answer: 'whole', toolUses: [], stopReason: 'end_turn', usage: null })
  expect(replies().map(r => r.text)).toEqual(['one two three ', 'one two three four five '])
  expect(replies().map(r => r.isDone)).toEqual([false, true])
  expect(new Set(replies().map(r => r.key)).size).toBe(1)
  const kinds = batches.flat().map(event => event.kind)
  expect(kinds.indexOf('turn-start') < kinds.indexOf('reply-text')).toBe(true)
  expect(kinds.lastIndexOf('reply-text') < kinds.indexOf('turn-complete')).toBe(true)
  const seqs = batches.flat().map(event => event.seq)
  expect(seqs).toEqual([...seqs].sort((a, b) => a - b))
})

test('a host that stops answering mid-reply holds no chunk back, and one reply waits behind it, not a backlog', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  const answers: ((status: number) => void)[] = []
  const { batches } = host(on, async batch => (batch.some(event => event.kind === 'reply-text') ? new Promise<number>(resolve => answers.push(resolve)) : 200))
  const pieces = Array.from({ length: 40 }, (_, i) => text(`${i} `))
  model(on, clock, pieces)
  await $.session.start(START)
  await $.turn.start({ text: 'hi', turnId: 't1' })

  const seen: TurnStepChunk[] = []
  const reading = (async () => {
    for await (const chunk of $.turn.step(STEP)) seen.push(chunk)
  })()
  // 40 pieces, 100 ms apart, and nothing added to them by the hung host.
  await clock.advance(4_000)
  await reading
  expect(seen.length).toBe(40)
  // Each post is given up on after two seconds, so about two of them were made.
  expect(answers.length <= 3).toBe(true)
  await $.turn.complete(COMPLETE)
  await clock.advance(1)

  // The turn's end went out at once, on a request of its own, with the whole
  // reply ahead of it and no backlog.
  const last = batches[batches.length - 1] ?? []
  expect(last.map(event => event.kind)).toEqual(['reply-text', 'turn-complete'])
  expect(last[0]?.text).toBe(pieces.map(p => (p.kind === 'text' ? p.text : '')).join(''))
  for (const settle of answers) settle(200)
})

// Reads one step to its end and keeps what came through.
function read(step: AsyncGenerator<TurnStepChunk, unknown>): { seen: TurnStepChunk[]; ended: Promise<unknown> } {
  const seen: TurnStepChunk[] = []
  const ended = (async () => {
    for await (const chunk of step) seen.push(chunk)
  })().catch((err: unknown) => err)
  return { seen, ended }
}

test('live text keeps moving after its first post, and less often as the reply grows', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  const { replies } = host(on)
  // 1,000 characters every 100 ms, for 3 seconds.
  model(on, clock, Array.from({ length: 30 }, () => text('a'.repeat(1_000))))
  await $.session.start(START)
  const { ended } = read($.turn.step(STEP))
  await clock.advance(3_100)
  await ended
  // Posts at 400, 700, 1,300, and 1,900 ms, then at the end, ahead of the next one due at 3,200.
  expect(replies().map(r => (r.text ?? '').length)).toEqual([3_000, 6_000, 12_000, 18_000, 30_000])
})

test('chunks that are not text pass through, in place', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  host(on)
  const pieces: TurnStepChunk[] = [
    { kind: 'thinking', index: 0, text: 'hmm' },
    text('Let me look.', 1),
    { kind: 'tool', index: 2, id: 'u1', name: 'Bash' },
    { kind: 'input', index: 2, json: '{"command":"ls"}' },
  ]
  model(on, clock, pieces)
  await $.session.start(START)
  const { seen, ended } = read($.turn.step(STEP))
  await clock.advance(1_000)
  await ended
  expect(seen).toEqual(pieces)
})

test('each step of each turn has a key of its own', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  const { replies } = host(on)
  model(on, clock, [text('hello')])
  await $.session.start(START)
  for (const step of [STEP, { ...STEP, index: 1 }, { ...STEP, turnId: 't2' }]) {
    const { ended } = read($.turn.step(step))
    await clock.advance(200)
    await ended
  }
  expect(replies().map(r => r.key)).toEqual(['t1:0:1', 't1:1:1', 't2:0:1'])
})

test('a request that fails still fails the step, after what it wrote', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  const { replies } = host(on)
  model(on, clock, [text('half a'), new Error('the request failed')])
  await $.session.start(START)
  const { seen, ended } = read($.turn.step(STEP))
  await clock.advance(1_000)
  // The kit reports a throw beneath the plugin in words of its own.
  expect((await ended) instanceof Error).toBe(true)
  expect(seen).toEqual([text('half a')])
  expect(replies().map(r => [r.text, r.isDone])).toEqual([['half a', true]])
})

test('live text moves again two seconds after a post the host never answers', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  let hung = 0
  const { replies } = host(on, async batch => (batch.some(event => event.kind === 'reply-text') && ++hung === 1 ? new Promise<number>(() => undefined) : 200), clock)
  model(on, clock, Array.from({ length: 40 }, (_, i) => text(`${i} `)))
  await $.session.start(START)
  const { ended } = read($.turn.step(STEP))
  await clock.advance(2_300)
  expect(replies().length).toBe(1)
  await clock.advance(500)
  expect(replies().length > 1).toBe(true)
  await clock.advance(2_000)
  await ended
})

test('an event the host never answers is sent again with the next one, after five seconds', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  let hung = 0
  const { batches } = host(on, async batch => (batch.some(event => event.kind === 'turn-start') && ++hung === 1 ? new Promise<number>(() => undefined) : 200), clock)
  await $.session.start(START)
  await clock.advance(1)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  // Still waiting for its answer, so nothing follows it yet.
  await clock.advance(4_900)
  await $.session.measure({ context: { window: 200_000 }, changed: ['rateLimits'], rateLimits: [] })
  await clock.advance(1)
  expect(batches[batches.length - 1]?.map(event => event.kind)).toEqual(['turn-start'])
  await clock.advance(200)
  await $.turn.complete(COMPLETE)
  await clock.advance(1)
  expect(batches[batches.length - 1]?.map(event => event.kind)).toEqual(['turn-start', 'measure', 'turn-complete'])
})

test('once an event has gone ahead of a live-text post, only its own request carries what follows', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  const answers: ((status: number) => void)[] = []
  const { batches } = host(on, async batch => (batch.some(event => event.kind === 'reply-text') ? new Promise<number>(resolve => answers.push(resolve)) : 200))
  model(on, clock, [text('hello')])
  await $.session.start(START)
  const { ended } = read($.turn.step(STEP))
  await clock.advance(200)
  await ended
  await $.turn.complete(COMPLETE)
  await clock.advance(1)
  const kinds = (): string[][] => batches.slice(1).map(batch => batch.map(event => event.kind))
  expect(kinds()).toEqual([['reply-text'], ['reply-text', 'turn-complete']])

  // The first is answered late. It starts nothing, and neither does an event.
  answers[0]?.(200)
  await clock.advance(1)
  await $.turn.start({ text: 'more', turnId: 't2' })
  await clock.advance(1)
  expect(kinds().length).toBe(2)

  answers[1]?.(200)
  await clock.advance(1)
  expect(kinds()[2]).toEqual(['turn-start'])
})

test('an event doesn’t wait for live text sent by the loop that had just sent another event', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  let answerStart = (_status: number): void => undefined
  const { batches } = host(on, async batch => {
    if (batch.some(event => event.kind === 'turn-start')) return new Promise<number>(resolve => (answerStart = resolve))
    return batch.every(event => event.kind === 'reply-text') ? new Promise<number>(() => undefined) : 200
  })
  model(on, clock, [text('hello')])
  await $.session.start(START)
  await clock.advance(1)
  await $.turn.start({ text: 'hi', turnId: 't1' })
  const { ended } = read($.turn.step(STEP))
  await clock.advance(200)
  await ended
  answerStart(200)
  await clock.advance(1)
  const last = (): string[] | undefined => batches[batches.length - 1]?.map(event => event.kind)
  expect(last()).toEqual(['reply-text'])

  await $.turn.complete(COMPLETE)
  await clock.advance(1)
  expect(last()).toEqual(['reply-text', 'turn-complete'])
})

test('the end of a block waits for no host', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  host(on, async batch => (batch.some(event => event.kind === 'reply-text') ? new Promise<number>(() => undefined) : 200))
  const pieces: TurnStepChunk[] = [text('one'), { kind: 'thinking', index: 1, text: 'hmm' }, text('two', 2), { kind: 'thinking', index: 3, text: 'so' }, text('three', 4)]
  model(on, clock, pieces)
  await $.session.start(START)
  const { seen } = read($.turn.step(STEP))
  // Five chunks, 100 ms apart, though the host never answered for the first block.
  await clock.advance(510)
  expect(seen).toEqual(pieces)
})

test('a fault in the live text never reaches the reply', () => {
  const fails = (): never => {
    throw new Error('a fault in the live text')
  }
  const timers: (() => void)[] = []
  const after = (_ms: number, then: () => void): void => void timers.push(then)

  // At a timer, at a post a timer makes, and at the post a block's end makes.
  const noTimer = followReply('t1:0', { after: fails, post: fails })
  noTimer.add(text('one'))
  noTimer.add(text('two'))
  noTimer.end()

  const noPost = followReply('t1:0', { after, post: fails })
  noPost.add(text('one'))
  for (const fire of timers) fire()

  const noEnd = followReply('t1:0', { after, post: fails })
  noEnd.add(text('one'))
  noEnd.add({ kind: 'thinking', index: 1, text: 'hmm' })
  noEnd.end()
  expect(timers.length).toBe(2)
})

test('after a fault, the step sends no more live text', () => {
  const timers: (() => void)[] = []
  let posts = 0
  const post = (): void => {
    posts += 1
    throw new Error('a fault in the live text')
  }
  const follower = followReply('t1:0', { after: (_ms, then) => void timers.push(then), post })
  follower.add(text('one'))
  timers[0]?.()
  follower.add(text('two'))
  follower.add({ kind: 'thinking', index: 1, text: 'hmm' })
  follower.end()
  expect([posts, timers.length]).toEqual([1, 1])
})

test('a finished block is posted at once, and what Claude does next starts no other', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  const { replies } = host(on)
  model(on, clock, [text('Let me look.'), { kind: 'tool', index: 1, id: 'u1', name: 'Bash' }, ...Array.from({ length: 10 }, (): TurnStepChunk => ({ kind: 'input', index: 1, json: ' ' }))])
  await $.session.start(START)
  const reading = (async () => {
    for await (const _ of $.turn.step(STEP)) void _
  })()
  // The text at 100 ms, the tool call at 200, and the first timer not due until 400.
  await clock.advance(210)
  expect(replies().map(r => [r.text, r.isDone])).toEqual([['Let me look.', true]])
  await clock.advance(2_000)
  await reading
  expect(replies().length).toBe(1)
})

test('an interrupted reply posts what it had, once', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  const { replies } = host(on)
  model(on, clock, Array.from({ length: 20 }, (_, i) => text(`${i} `)))
  await $.session.start(START)

  const reading = (async () => {
    let count = 0
    for await (const _ of $.turn.step(STEP)) if (++count === 2) break
  })()
  await clock.advance(200)
  await reading
  await clock.advance(5_000)
  expect(replies().map(r => [r.text, r.isDone])).toEqual([['0 1 ', true]])
})

test('a subagent’s reply is not posted', async ($, on) => {
  mock.env(on, LINKED)
  const clock = mock.clock(on)
  const { replies } = host(on)
  model(on, clock, [text('a subagent speaks')])
  await $.session.start(START)
  const reading = (async () => {
    for await (const _ of $.turn.step({ ...STEP, agentId: 'a1' })) void _
  })()
  await clock.advance(1_000)
  await reading
  expect(replies()).toEqual([])
})

test('a session Codello did not start posts no reply text', async ($, on) => {
  mock.env(on, { ...LINKED, CODELLO_SESSION: '' })
  const clock = mock.clock(on)
  const { batches, replies } = host(on)
  model(on, clock, [text('hello')])
  await $.session.start(START)
  const reading = (async () => {
    for await (const _ of $.turn.step(STEP)) void _
  })()
  await clock.advance(1_000)
  await reading
  expect(batches.length).toBe(1)
  expect(replies()).toEqual([])
})

test('with no link, the reply passes through and nothing is posted', async ($, on) => {
  mock.env(on, { CODELLO_SESSION: 'sess-1' })
  const clock = mock.clock(on)
  const { batches } = host(on)
  model(on, clock, [text('hello')])
  await $.session.start(START)
  const seen: TurnStepChunk[] = []
  const reading = (async () => {
    for await (const chunk of $.turn.step(STEP)) seen.push(chunk)
  })()
  await clock.advance(1_000)
  await reading
  expect(seen).toEqual([text('hello')])
  expect(batches).toEqual([])
})
