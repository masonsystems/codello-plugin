import { expect, mock, test } from 'claude-code/testing'
import type { AgentInfo, AgentStatus, On, SessionSendResult } from 'claude-code'

import { CHECK_MS, SETTLE_CHECKS, StoppedTeammates, WAKE_TEXT } from './teammate-wake'

const START = { cwd: '/w', surface: 'terminal', isInteractive: true } as const
const ENV = { CODELLO_SESSION: 'pty-1', CODELLO_CONFIG_DIR: '/cfg' }
const BUILDER = 'a-builder'

type Kind = AgentInfo['kind']
const row = (status: AgentStatus, id = BUILDER, kind: Kind = 'in_process_teammate') => ({ id, kind, status })
const ended = (agentId?: string) =>
  ({ answer: '', durationMs: 5, isAborted: false, turnId: 't1', reason: 'answer', ...(agentId ? { agentId } : {}) }) as const

interface World {
  agents: ReturnType<typeof row>[]
  // What each config file holds; a path that isn't here can't be read.
  files: Record<string, string>
  lists: number
  sent: { to: unknown; text: string }[]
  send: () => SessionSendResult
  // Runs inside each config read.
  onRead: () => Promise<unknown>
}

// Stands for Claude Code beneath the plugin.
function claude(on: On, files: Record<string, string> = { '/cfg/config.json': '{"stallNudge":true}' }): World {
  const world: World = { agents: [], files, lists: 0, sent: [], send: () => ({ isDelivered: true }), onRead: async () => undefined }
  on('session.start', (_, e) => ({ cwd: e.cwd }))
  on('state.get', () => ({ value: { value: undefined, version: 0 } }))
  on('turn.start', (_, e) => ({ turnId: e.turnId }))
  on('turn.complete', () => ({ text: '' }))
  on('tool.call', () => ({ result: {} }))
  on('agent.list', () => {
    world.lists += 1
    return { value: world.agents as unknown as AgentInfo[] }
  })
  on('fs.read', async (_, e) => {
    await world.onRead()
    const text = world.files[e.path]
    if (text === undefined) throw new Error('ENOENT')
    return { value: text }
  })
  on('session.send', (_, e) => {
    world.sent.push({ to: e.to, text: e.text })
    return world.send()
  })
  return world
}

test('a teammate whose background task finished after its turn ended is woken once', async ($, on) => {
  mock.env(on, ENV)
  const clock = mock.clock(on)
  const world = claude(on)
  await $.session.start(START)
  world.agents = [row('waiting')]
  await $.turn.complete(ended(BUILDER))
  await clock.advance(20 * CHECK_MS)
  expect(world.sent.length).toBe(0)

  world.agents = [row('idle')]
  await clock.advance(2 * CHECK_MS)
  expect(world.sent.length).toBe(1)
  expect(JSON.stringify(world.sent[0]?.to)).toContain(BUILDER)
  expect(world.sent[0]?.text).toBe(WAKE_TEXT)

  await clock.advance(60 * CHECK_MS)
  expect(world.sent.length).toBe(1)
})

test('a second task that finishes later wakes the teammate again', async ($, on) => {
  mock.env(on, ENV)
  const clock = mock.clock(on)
  const world = claude(on)
  await $.session.start(START)
  for (const turnId of ['t1', 't2']) {
    await $.turn.start({ text: '', turnId, agentId: BUILDER })
    world.agents = [row('waiting')]
    await $.turn.complete({ ...ended(BUILDER), turnId })
    await clock.advance(2 * CHECK_MS)
    world.agents = [row('idle')]
    await clock.advance(3 * CHECK_MS)
  }
  expect(world.sent.length).toBe(2)
})

test('a teammate that started a turn by itself is not woken', async ($, on) => {
  mock.env(on, ENV)
  const clock = mock.clock(on)
  const world = claude(on)
  await $.session.start(START)
  world.agents = [row('waiting')]
  await $.turn.complete(ended(BUILDER))
  await clock.advance(CHECK_MS)
  world.agents = [row('idle')]
  await clock.advance(CHECK_MS)
  await $.turn.start({ text: '', turnId: 't2', agentId: BUILDER })
  await $.turn.complete({ ...ended(BUILDER), turnId: 't2' })
  await clock.advance(10 * CHECK_MS)
  expect(world.sent.length).toBe(0)
})

test('a teammate that waited on a plan’s approval is not woken, and its next background task still wakes it', async ($, on) => {
  mock.env(on, ENV)
  const clock = mock.clock(on)
  const world = claude(on)
  await $.session.start(START)
  await $.tool.call({ tool: 'ExitPlanMode', agentId: BUILDER } as never)
  world.agents = [row('waiting')]
  await $.turn.complete(ended(BUILDER))
  await clock.advance(2 * CHECK_MS)
  world.agents = [row('idle')]
  await clock.advance(5 * CHECK_MS)
  expect(world.sent.length).toBe(0)

  await $.tool.call({ tool: 'Bash', command: 'make', agentId: BUILDER } as never)
  world.agents = [row('waiting')]
  await $.turn.complete(ended(BUILDER))
  await clock.advance(2 * CHECK_MS)
  world.agents = [row('idle')]
  await clock.advance(3 * CHECK_MS)
  expect(world.sent.length).toBe(1)
})

test('a teammate whose turn was interrupted is not woken, and after its next turn it is', async ($, on) => {
  mock.env(on, ENV)
  const clock = mock.clock(on)
  const world = claude(on)
  await $.session.start(START)
  for (const [isAborted, wakes] of [[true, 0], [false, 1]] as const) {
    await $.turn.start({ text: '', turnId: 't1', agentId: BUILDER })
    world.agents = [row('waiting')]
    await $.turn.complete({ ...ended(BUILDER), isAborted })
    await clock.advance(2 * CHECK_MS)
    world.agents = [row('idle')]
    await clock.advance(5 * CHECK_MS)
    expect(world.sent.length).toBe(wakes)
  }
})

test('a teammate that starts a turn while the setting is being read is not woken', async ($, on) => {
  mock.env(on, ENV)
  const clock = mock.clock(on)
  const world = claude(on)
  let reads = 0
  world.onRead = () => {
    reads += 1
    return $.turn.start({ text: '', turnId: 't2', agentId: BUILDER })
  }
  await $.session.start(START)
  world.agents = [row('waiting')]
  await $.turn.complete(ended(BUILDER))
  await clock.advance(CHECK_MS)
  world.agents = [row('idle')]
  await clock.advance(5 * CHECK_MS)
  expect(reads).toBe(1)
  expect(world.sent.length).toBe(0)
})

for (const [why, env, files] of [
  ['the setting is off', ENV, { '/cfg/config.json': '{"stallNudge":false}' }],
  ['the setting was never set', ENV, { '/cfg/config.json': '{}' }],
  ['the config file is missing', ENV, {}],
  ['the config file is not JSON', ENV, { '/cfg/config.json': '{' }],
  ['Codello did not start the session', { CODELLO_CONFIG_DIR: '/cfg' }, { '/cfg/config.json': '{"stallNudge":true}' }],
] as const) {
  test(`nobody is woken when ${why}`, async ($, on) => {
    mock.env(on, env)
    const clock = mock.clock(on)
    const world = claude(on, files)
    await $.session.start(START)
    world.agents = [row('waiting')]
    await $.turn.complete(ended(BUILDER))
    await clock.advance(CHECK_MS)
    world.agents = [row('idle')]
    await clock.advance(10 * CHECK_MS)
    expect(world.sent.length).toBe(0)
  })
}

for (const dir of ['.codetogo', '.codello']) {
  test(`with no config directory named, the setting is read from ~/${dir}`, async ($, on) => {
    mock.env(on, { CODETOGO_SESSION: 'pty-1', HOME: '/home/e' })
    const clock = mock.clock(on)
    const world = claude(on, { [`/home/e/${dir}/config.json`]: '{"stallNudge":true}' })
    await $.session.start(START)
    world.agents = [row('waiting')]
    await $.turn.complete(ended(BUILDER))
    await clock.advance(CHECK_MS)
    world.agents = [row('idle')]
    await clock.advance(3 * CHECK_MS)
    expect(world.sent.length).toBe(1)
  })
}

test('a wake Claude Code refuses or fails is not retried, and the next one is still sent', async ($, on) => {
  mock.env(on, ENV)
  const clock = mock.clock(on)
  const world = claude(on)
  await $.session.start(START)
  const answers: World['send'][] = [
    () => ({ isDelivered: false, reason: 'gone' }),
    () => {
      throw new Error('no such call')
    },
    () => ({ isDelivered: true }),
  ]
  for (const [index, answer] of answers.entries()) {
    world.send = answer
    world.agents = [row('waiting')]
    await $.turn.complete(ended(BUILDER))
    await clock.advance(2 * CHECK_MS)
    world.agents = [row('idle')]
    await clock.advance(10 * CHECK_MS)
    expect(world.sent.length).toBe(index + 1)
  }
})

test('a teammate already stopped when the module loads is still watched', async ($, on) => {
  mock.env(on, ENV)
  const clock = mock.clock(on)
  const world = claude(on)
  world.agents = [row('waiting')]
  await $.session.start(START)
  await clock.advance(20 * CHECK_MS)
  world.agents = [row('idle')]
  await clock.advance(3 * CHECK_MS)
  expect(world.sent.length).toBe(1)
})

test('the agent list is not read while no stopped teammate has work running', async ($, on) => {
  mock.env(on, ENV)
  const clock = mock.clock(on)
  const world = claude(on)
  await $.session.start(START)
  await clock.advance(60 * CHECK_MS)
  expect(world.lists).toBe(SETTLE_CHECKS)

  world.agents = [row('idle')]
  await $.turn.complete(ended(BUILDER))
  await clock.advance(60 * CHECK_MS)
  expect(world.lists).toBe(2 * SETTLE_CHECKS)
})

test('a subagent, and a teammate that left the list, are never due', () => {
  const agents = new StoppedTeammates()
  agents.read([row('waiting', 's1', 'local_agent'), row('waiting')])
  agents.read([row('idle', 's1', 'local_agent')])
  expect(agents.isEmpty).toBe(true)
  agents.read([row('idle', 's1', 'local_agent'), row('idle')])
  expect(agents.read([row('idle', 's1', 'local_agent'), row('idle')])).toEqual([])
})
