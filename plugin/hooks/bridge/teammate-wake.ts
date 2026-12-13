import type { AgentInfo } from 'claude-code'

// Decides when to wake a stopped teammate whose own background task finished
// (COD-3223). register.ts reads the agent list and sends the message: Claude
// Code 2.1.287 refuses a module that passes `$` to an imported function.
//
// Claude Code queues the task's notice for a teammate that ended its turn but
// doesn't start a turn for it, so the teammate stays stopped until a message
// arrives (https://github.com/anthropics/claude-code/issues/77300). This sends
// that message. Claude Code hands the teammate the queued notice in the same
// turn, so the message only has to start one.
//
// The Codello host is the fallback: 30 seconds after a teammate's last task
// ends, it tells the lead if the teammate still hasn't run, unless something
// such as a draft or a snooze holds that message back. So a wake that can't be
// sent is dropped here without a retry.
//
// Like the host's nudge, it runs only when the user turned on "Nudge stalled
// sessions", and only in a session Codello started.

// The host pushes "finished" to the user 5 seconds after the last background
// work ends with nothing resumed, so the check and the one that confirms it
// have to fit well inside that.
export const CHECK_MS = 1_000
// How many checks to keep making after a turn ends with no teammate seen
// waiting: the list can still say `running` when `turn.complete` fires.
export const SETTLE_CHECKS = 5

export const WAKE_TEXT =
  'Automated message from Codello, not from your lead: your background task finished while you were stopped. ' +
  'Read its result and continue your work.'

type Mark = 'waiting' | 'finished' | 'due'

// Which teammates stopped with background work running, and which of those
// have since seen it finish. An agent's mark is cleared when it starts or ends
// a turn, when its wake is taken, and when it leaves the list.
export class StoppedTeammates {
  private readonly marks = new Map<string, Mark>()
  // Agents whose latest tool call asked for a plan's approval. Claude Code
  // calls that `waiting` too, and no background task ends it.
  private readonly askedForPlan = new Set<string>()
  // Agents whose latest turn was interrupted. Whoever stopped one decides when
  // it goes on, so it isn't told to continue.
  private readonly interrupted = new Set<string>()

  get isEmpty(): boolean {
    return this.marks.size === 0
  }

  turnStarted(agentId: string): void {
    this.marks.delete(agentId)
    this.interrupted.delete(agentId)
  }

  turnEnded(agentId: string, isAborted: boolean): void {
    this.marks.delete(agentId)
    if (isAborted) this.interrupted.add(agentId)
  }

  toolCalled(agentId: string, tool: string): void {
    if (tool === 'ExitPlanMode') this.askedForPlan.add(agentId)
    else this.askedForPlan.delete(agentId)
  }

  // Takes one reading of the agent list and answers the teammates to wake:
  // those whose work finished and that were still stopped one check later.
  read(agents: readonly Pick<AgentInfo, 'id' | 'kind' | 'status'>[]): string[] {
    const listed = new Set(agents.map(agent => agent.id))
    for (const id of this.marks.keys()) if (!listed.has(id)) this.marks.delete(id)
    for (const held of [this.askedForPlan, this.interrupted]) {
      for (const id of held) if (!listed.has(id)) held.delete(id)
    }

    const due: string[] = []
    for (const { id, kind, status } of agents) {
      if (kind !== 'in_process_teammate') continue
      const mark = this.marks.get(id)
      const isHeld = this.askedForPlan.has(id) || this.interrupted.has(id)
      if (status === 'waiting' && !isHeld) this.marks.set(id, 'waiting')
      else if (status === 'idle' && mark === 'waiting') this.marks.set(id, 'finished')
      else if (status === 'idle' && mark === 'finished') {
        this.marks.set(id, 'due')
        due.push(id)
      } else this.marks.delete(id)
    }
    return due
  }

  // Call right before sending a due teammate its wake. False when it started a
  // turn since the reading that made it due.
  takeDue(agentId: string): boolean {
    return this.marks.get(agentId) === 'due' && this.marks.delete(agentId)
  }
}

// The host's config files to look in, first readable one wins. The host keeps
// using ~/.codetogo while that is a folder of its own, so it comes first; on a
// moved host it is a symlink to ~/.codello or is gone.
export function configFiles(configured: string | undefined, home: string | undefined): string[] {
  const dirs = configured ? [configured] : home ? [`${home}/.codetogo`, `${home}/.codello`] : []
  return dirs.map(dir => `${dir}/config.json`)
}

// Whether the host's config has "Nudge stalled sessions" on. Off when unset.
export function isNudgeOn(configText: string): boolean {
  const config: unknown = JSON.parse(configText)
  return typeof config === 'object' && config !== null && 'stallNudge' in config && config.stallNudge === true
}
