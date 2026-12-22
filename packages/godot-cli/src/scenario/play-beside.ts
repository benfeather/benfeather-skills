// A round of plays side by side. One waits for its turn on the machine only while none of the
// round plays; the others join it on what is free at that moment, so no play ever queues behind a
// sibling, and with room for one they play in turn.

/** A play under way. */
export type Joined<T> = Readonly<{ played: Promise<T> }>

/** How a round's plays start and stop. */
export interface Starts<P, T> {
  /** Waits for the play's turn, says when it has begun, and plays it. */
  readonly turn: (item: P, begun: () => void) => Promise<T>
  /** Starts the play on what is free now, or gives undefined when that isn't enough. */
  readonly join: (item: P) => Promise<Joined<T> | undefined>
  /** Stops the plays under way, once one has thrown. */
  readonly stop: () => void
}

/** What a play gave, and whether a sibling played during any of it. */
export type Outcome<T> = Readonly<{ value: T; beside: boolean }>

/** How soon a play that found no room looks again, should another run give some back. */
const lookAgainMs = 1000

/** A play under way: whether a sibling has played during it, and its end, which never rejects. */
type UnderWay = { beside: boolean; ended: Promise<void> }

/**
 * Waits for the first of `plays` to end, or for lookAgainMs.
 * @param plays - The plays under way.
 */
async function oneEnds(plays: Iterable<UnderWay>): Promise<void> {
  const { promise: soon, resolve } = Promise.withResolvers<void>()
  const timer = setTimeout(resolve, lookAgainMs)
  await Promise.race([soon, ...[...plays].map(({ ended }) => ended)])
  clearTimeout(timer)
}

/** The plays of one round: those still to start, those under way, and what the rest gave. */
class Round<P, T> {
  readonly outcomes: Outcome<T>[] = []
  private readonly waiting: Map<number, P>
  private readonly underWay = new Set<UnderWay>()
  private failure: Readonly<{ error: unknown }> | undefined
  private readonly starts: Starts<P, T>

  constructor(items: readonly P[], starts: Starts<P, T>) {
    this.waiting = new Map(items.entries())
    this.starts = starts
  }

  /** Plays them all, or throws the first error once every play under way has ended. */
  async play(): Promise<void> {
    while (this.waiting.size > 0 && this.failure === undefined) {
      // oxlint-disable-next-line eslint/no-await-in-loop -- each look follows the plays before it
      await this.startWhatFits()
      // oxlint-disable-next-line eslint/no-await-in-loop -- each look follows the plays before it
      if (this.waiting.size > 0 && this.underWay.size > 0) await oneEnds(this.underWay)
    }
    await Promise.all([...this.underWay].map(({ ended }) => ended))
    if (this.failure !== undefined) throw this.failure.error
  }

  private async startWhatFits(): Promise<void> {
    try {
      for (const [index, item] of this.waiting) {
        if (this.failure !== undefined) return
        // oxlint-disable-next-line eslint/no-await-in-loop -- a play takes its room before the next looks
        if (this.underWay.size === 0) await this.takeTurn(index, item)
        // oxlint-disable-next-line eslint/no-await-in-loop -- a play takes its room before the next looks
        else await this.tryJoin(index, item)
      }
    } catch (error) {
      this.fail(error)
    }
  }

  /**
   * Starts a play in its turn, and returns once it has begun, or ended without beginning.
   * @param index - Its place in the round.
   * @param item - The play.
   */
  private async takeTurn(index: number, item: P): Promise<void> {
    const { promise: begun, resolve } = Promise.withResolvers<void>()
    const { ended } = this.track(index, this.starts.turn(item, resolve))
    await Promise.race([begun, ended])
  }

  private async tryJoin(index: number, item: P): Promise<void> {
    const joined = await this.starts.join(item)
    if (joined !== undefined) this.track(index, joined.played)
  }

  private track(index: number, played: Promise<T>): UnderWay {
    this.waiting.delete(index)
    for (const sibling of this.underWay) sibling.beside = true
    const play: UnderWay = { beside: this.underWay.size > 0, ended: Promise.resolve() }
    const settle = async () => {
      try {
        this.outcomes[index] = { value: await played, beside: play.beside }
      } catch (error) {
        this.fail(error)
      } finally {
        this.underWay.delete(play)
      }
    }
    this.underWay.add(play)
    play.ended = settle()
    return play
  }

  /**
   * Keeps the round's first error, and stops the plays under way for it.
   * @param error - The error.
   */
  private fail(error: unknown): void {
    if (this.failure !== undefined) return
    this.failure = { error }
    this.starts.stop()
  }
}

/**
 * Plays `items` side by side: one in its turn, the others joining it while there is room, tried
 * again as each play ends and every lookAgainMs. A play that throws stops the others and starts no
 * more, as it does in turn.
 * @param items - The plays.
 * @param starts - How they start and stop.
 * @returns What each gave, in the items' order.
 * @throws What the first play to throw threw, once the others have ended.
 */
export async function playBeside<P, T>(
  items: readonly P[],
  starts: Starts<P, T>,
): Promise<readonly Outcome<T>[]> {
  const round = new Round(items, starts)
  await round.play()
  return round.outcomes
}
