import { expect, mock, test } from 'claude-code/testing'
import type { HttpInit, On, TurnStepChunk } from 'claude-code'

import { LIVE_REPLY_MAX_CHARS, LiveReply, liveReplyIntervalMs } from './live-reply'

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
function host(on: On, answer: (batch: Posted[]) => Promise<number> = async () => 200): { batches: Posted[][]; replies: () => Posted[] } {
  const batches: Posted[][] = []
  on('session.start', ($, e) => ({ cwd: e.cwd }))
  on('env.set', () => ({ value: undefined }))
  on('turn.start', ($, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('http.fetch', async ($, e) => {
    const init: HttpInit | undefined = e.init
    if (e.url.includes('/v1/inbound')) return { value: { status: 409, ok: false, headers: {}, text: '' } }
    if (e.url.endsWith('/v1/events')) {
      const batch = (JSON.parse(String(init?.body)) as { events: Posted[] }).events
      batches.push(batch)
      const status = await answer(batch)
      return { value: { status, ok: status === 200, headers: {}, text: '{}' } }
    }
    return { value: { status: 200, ok: true, headers: {}, text: '{}' } }
  })
  return { batches, replies: () => batches.flat().filter(event => event.kind === 'reply-text') }
}

test('the text starts over under a new key after an engine chunk, as a retry and a second block do', () => {
  const reply = new LiveReply('t1:0')
  reply.add(engine(1))
  reply.add(text('The first att'))
  expect(reply.take()).toEqual({ key: 't1:0:1', text: 'The first att', isDone: false })
  // The engine chunk ends the block, so its text goes out once more, as done.
  expect(reply.add(engine(2))).toBe('ended')
  expect(reply.take()).toEqual({ key: 't1:0:1', text: 'The first att', isDone: true })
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
  await $.turn.complete(COMPLETE)
  expect(answers.length).toBe(1)
  const held = batches.length

  answers[0]?.(200)
  await clock.advance(1)
  const next = batches[held] ?? []
  expect(next.filter(event => event.kind === 'reply-text').map(event => event.text)).toEqual([pieces.map(p => (p.kind === 'text' ? p.text : '')).join('')])
  expect(next[next.length - 1]?.kind).toBe('turn-complete')
  for (const settle of answers) settle(200)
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
