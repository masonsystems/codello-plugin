import type { OutboundEvent } from './wire'

// The events waiting to reach the host, oldest first. A batch is taken from
// the front and acknowledged by the last sequence number it carried, never by
// its length: while it is in flight, an overflow can trim the front, and
// counting off the batch's length after that would drop events never sent.
export class EventQueue {
  private readonly events: OutboundEvent[] = []

  constructor(
    private readonly maxEvents: number,
    private readonly maxBatch: number,
  ) {}

  get size(): number {
    return this.events.length
  }

  // Whether an event of any other kind is waiting.
  hasMoreThan(kind: string): boolean {
    return this.events.some(event => event.kind !== kind)
  }

  // Adds an event; past the bound, the oldest fall off the front, so a host
  // that is down costs a bounded amount of memory.
  push(event: OutboundEvent): void {
    this.events.push(event)
    if (this.events.length > this.maxEvents) this.events.splice(0, this.events.length - this.maxEvents)
  }

  // Adds an event that makes every unsent one of its kind out of date, so
  // however long the host is away, one of them waits at most. A batch in
  // flight is a copy, and acknowledges by number, so it is not disturbed.
  pushLatest(event: OutboundEvent): void {
    const kept = this.events.filter(waiting => waiting.kind !== event.kind)
    this.events.splice(0, this.events.length, ...kept)
    this.push(event)
  }

  // The next batch to send, oldest first; a copy, so a push or trim during the
  // send leaves it as it was.
  batch(): OutboundEvent[] {
    return this.events.slice(0, this.maxBatch)
  }

  // The host took `sent`: drop it, and only it, from the front.
  acknowledge(sent: readonly OutboundEvent[]): void {
    const last = sent[sent.length - 1]
    if (last === undefined) return
    let taken = 0
    while (taken < this.events.length && (this.events[taken]?.seq ?? Infinity) <= last.seq) taken += 1
    this.events.splice(0, taken)
  }
}
