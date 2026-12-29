import type { TurnStepChunk } from 'claude-code'

// The text of the reply Claude is writing, gathered from `turn.step`'s chunks
// (COD-3725), and when to post it. register.ts does the posting; nothing here
// waits for the host.

// The host shows no more than this much of a reply while it is written, and
// the finished message arrives whole.
export const LIVE_REPLY_MAX_CHARS = 64_000

export interface LiveReplyText {
  // Adjacent text blocks in one attempt share a key.
  key: string
  text: string
  // The reply is finished or was cut off, so the next message in the transcript
  // is this text, whatever another plugin made of its words.
  isDone: boolean
}

// A chunk adds text, ends the reply, or leaves it alone.
export type LiveReplyChange = 'grew' | 'ended' | null

// How long to gather text between two posts. Each post carries the whole text
// so far, so a long reply posts less often.
export function liveReplyIntervalMs(length: number): number {
  if (length <= 4_000) return 300
  if (length <= 16_000) return 600
  return 1_200
}

export class LiveReply {
  private text = ''
  private part = 0
  private blockIndex: number | null = null
  private afterEngine = false
  private hasNews = false

  constructor(private readonly stepKey: string) {}

  get length(): number {
    return this.text.length
  }

  // Claude Code sends engine chunks between citations and before a retry.
  // Wait for the next text block to tell them apart. Citations advance the
  // index, while a retry starts over within the same step.
  add(chunk: TurnStepChunk): LiveReplyChange {
    if (chunk.kind === 'engine') {
      this.afterEngine = true
      return null
    }
    if (chunk.kind !== 'text') return this.end() ? 'ended' : null
    const retry = this.afterEngine && this.blockIndex !== null && chunk.index <= this.blockIndex
    if (chunk.text === '') return retry && this.end() ? 'ended' : null
    if (this.blockIndex === null || retry) {
      this.part += 1
      this.text = ''
    }
    this.blockIndex = chunk.index
    this.afterEngine = false
    if (this.text.length >= LIVE_REPLY_MAX_CHARS) return null
    this.text = (this.text + chunk.text).slice(0, LIVE_REPLY_MAX_CHARS)
    this.hasNews = true
    return 'grew'
  }

  // End the reply once, even if several tool chunks follow it.
  end(): boolean {
    this.afterEngine = false
    if (this.blockIndex === null) return false
    this.blockIndex = null
    this.hasNews = true
    return true
  }

  // The text so far, or null when it was already taken.
  take(): LiveReplyText | null {
    if (!this.hasNews) return null
    this.hasNews = false
    return { key: `${this.stepKey}:${this.part}`, text: this.text, isDone: this.blockIndex === null }
  }
}

export interface ReplyFollower {
  add(chunk: TurnStepChunk): void
  end(): void
}

// Gathers one step's reply and has it posted as it grows, and at once when a
// reply ends. It runs between Claude's chunks, so neither method throws: a fault
// here ends this step's live text and touches nothing else.
export function followReply(
  stepKey: string,
  deps: { after: (ms: number, then: () => void) => void; post: (reply: LiveReply) => void },
): ReplyFollower {
  const reply = new LiveReply(stepKey)
  let isPostDue = false
  let hasFailed = false
  const guarded = (work: () => void): void => {
    if (hasFailed) return
    try {
      work()
    } catch {
      hasFailed = true
    }
  }
  return {
    add: chunk =>
      guarded(() => {
        const change = reply.add(chunk)
        if (change === 'ended') deps.post(reply)
        if (change !== 'grew' || isPostDue) return
        isPostDue = true
        deps.after(liveReplyIntervalMs(reply.length), () => {
          isPostDue = false
          guarded(() => deps.post(reply))
        })
      }),
    // A post still due finds nothing new to send.
    end: () =>
      guarded(() => {
        if (reply.end()) deps.post(reply)
      }),
  }
}
