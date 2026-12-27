import type { TurnStepChunk } from 'claude-code'

// The text of the reply Claude is writing, gathered from `turn.step`'s chunks
// (COD-3725), and when to post it. register.ts does the posting; nothing here
// waits for the host.

// The host shows no more than this much of a reply while it is written, and
// the finished message arrives whole.
export const LIVE_REPLY_MAX_CHARS = 64_000

export interface LiveReplyText {
  // Names one text block of one attempt; a new key replaces the text before it.
  key: string
  text: string
  // The block is finished or was cut off, so the next message in the transcript
  // is this text, whatever another plugin made of its words.
  isDone: boolean
}

// What a chunk did to the reply: more text, the end of a block, or nothing.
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
  private isBlockOpen = false
  private hasNews = false

  constructor(private readonly stepKey: string) {}

  get length(): number {
    return this.text.length
  }

  // Takes one chunk and says what it did.
  //
  // When a connection drops mid-reply, Claude Code sends the request again
  // inside the same step, and the second attempt's text carries the same block
  // index as the first's. What separates them is the `engine` chunks between:
  // one block's text arrives with none inside it (measured on 2.1.358, pings
  // included). So any chunk but text ends the block, and text after it starts
  // over under a new key.
  add(chunk: TurnStepChunk): LiveReplyChange {
    if (chunk.kind !== 'text') return this.end() ? 'ended' : null
    if (chunk.text === '') return null
    if (!this.isBlockOpen) {
      this.isBlockOpen = true
      this.part += 1
      this.text = ''
    }
    if (this.text.length >= LIVE_REPLY_MAX_CHARS) return null
    this.text = (this.text + chunk.text).slice(0, LIVE_REPLY_MAX_CHARS)
    this.hasNews = true
    return 'grew'
  }

  // The block being written is over; true when there was one.
  end(): boolean {
    if (!this.isBlockOpen) return false
    this.isBlockOpen = false
    this.hasNews = true
    return true
  }

  // The text so far, or null when it was already taken.
  take(): LiveReplyText | null {
    if (!this.hasNews) return null
    this.hasNews = false
    return { key: `${this.stepKey}:${this.part}`, text: this.text, isDone: !this.isBlockOpen }
  }
}

export interface ReplyFollower {
  add(chunk: TurnStepChunk): void
  end(): void
}

// Gathers one step's reply and has it posted as it grows, and at once when a
// block ends. It runs between Claude's chunks, so neither method throws: a fault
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
