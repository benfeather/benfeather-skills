/**
 * A checkout lease this process holds. `release` lets it go for good, at the operation's end;
 * `setDown` lets it go while the holder waits on something slower, so the checkout's other
 * operations run meanwhile, and `takeBack` takes it again at its first take's place in line, the
 * front, so it waits only for whoever holds it now, saying what sits idle `meanwhile`, for up to
 * `waitMs` (takeBackWaitMs by default), a backstop that fails naming the holder rather than hang. A
 * lease handed over by a parent (leaseHandover, `handedOver`) is the parent's: this process never
 * lets it go, so release, setDown and takeBack leave it held. `lost` aborts, its reason a
 * LEASE_LOST ToolError naming the taker, should a waiter judge this holder dead and take the lease
 * from it, or its heartbeat fail for as long as that takes: the run stops, and only that run.
 */
export type HeldLease = {
  readonly handedOver: boolean
  readonly lost: AbortSignal
  /** The environment that hands this lease to a child godot-dev command (leaseHandover). */
  readonly handover: Readonly<Record<string, string>>
  readonly release: () => void
  readonly setDown: () => void
  readonly takeBack: (
    options?: Readonly<{ signal?: AbortSignal | undefined; meanwhile?: string; waitMs?: number }>,
  ) => Promise<void>
}
