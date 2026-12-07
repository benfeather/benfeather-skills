// The admission's interface types (admission.ts re-exports them): what a run declares, what its
// launch is given, and the one seam to the machine.

import type { GpuCard } from './gpu-card.ts'
import type { MemoryMachine } from './memory-floor.ts'
import type { MemoryFloor } from './memory.ts'
import type { SizeSetting } from './slot-pool.ts'

/** An environment as processes inherit it. */
export type Env = Readonly<Record<string, string | undefined>>

/** How a run draws: on the card (the GPU lease), in software, or not at all. */
export type Render = 'gpu' | 'software' | 'headless'

/**
 * What one engine process claims of the machine's engine memory while it runs, the use it is
 * expected to reach (at least one byte: no run claims nothing); its cap, resident, which the
 * watchdog and its systemd scope enforce (undefined where the tool's limit setting is 0, which caps
 * nothing); and the setting that raises the cap, named when a run outgrows it.
 */
export type MemoryClaim = Readonly<{
  claimBytes: number
  limitBytes: number | undefined
  setting: string
}>

/**
 * One process a run starts: whether it draws, its memory claim, and how many engine slots it takes
 * (one unless said: more for a process that spreads each frame over several cores, as software
 * drawing does).
 */
export type Engine = Readonly<{
  render: 'drawn' | 'headless'
  memory: MemoryClaim
  slots?: number | undefined
}>

/**
 * The machine admission reads, its one seam: the folder its pools live in, its memory and clock
 * (the floor's), its graphics card (the GPU lease's size), and the keeper a started process's
 * records are left to once its grants pass to it.
 */
export type Machine = Readonly<{
  pools: string
  memory: MemoryMachine
  card: () => Promise<GpuCard>
  /** Beats `records` while process `pid` runs, outliving this process, and removes them after. */
  keepHeld: (pid: number, records: readonly string[]) => void
}>

/**
 * A lease a root caller holds on its checkout, which its tool defines: set down while its run
 * queues for the GPU, and taken back at the front of the checkout's line once the GPU is its own.
 * The admissions it makes hold it for what runs inside them.
 */
export type CheckoutLease = Readonly<{
  setDown: () => void
  takeBack: (
    options?: Readonly<{ signal?: AbortSignal | undefined; meanwhile?: string }>,
  ) => Promise<void>
}>

/**
 * A root admission's caller: its processes' environment, what cancels its waits, the machine, and
 * the calling tool's settings, which every admission nested in it shares: the tool's name (its
 * processes' systemd scopes carry it), its engine slot pool's size, its memory floor, how long a
 * launch waits without its queue moving (else GODOT_DEV_SLOT_WAIT, else 90 s outside a job), and
 * the checkout lease it holds itself, if any (never one a parent handed it, which it cannot set
 * down). With `inheritsLease` it runs under the checkout lease a parent process handed down
 * instead, which the live admission its environment names must still hold.
 */
export type Caller = Readonly<{
  env: Env
  signal?: AbortSignal | undefined
  machine: Machine
  owner: string
  slots?: SizeSetting | undefined
  floor: MemoryFloor
  waitMs?: number | undefined
  checkout?: CheckoutLease | undefined
  inheritsLease?: boolean | undefined
}>

/** What a launch holds: the environment its processes inherit it through, its grant, its waits. */
export type Admission = Readonly<{
  env: Env
  /** How it draws as granted: timed when it has the card alone, its own grant or an enclosing one. */
  granted: Readonly<{ render: Render; timed: boolean }>
  /** Milliseconds spent waiting for its grants, which a run's time leaves out. */
  waitedMs: number
  /** Why it holds less than it asked (a claim over a whole pool), said in its job's log too. */
  note?: string
}>

/** A run's declaration: everything admission needs to know to admit it. */
export type Run = Readonly<{
  /** Names the holder in waits and refusals. */
  operation: string
  render?: Render | undefined
  /** It times frames, so it takes the whole GPU lease: gpu only. */
  timed?: boolean | undefined
  /** Each process it starts, with its claim; none is a turn, holding the GPU or the lease alone. */
  engines: readonly Engine[]
  /** StartedProcess: its grants pass to the process its launch returns, held until that exits. */
  holder?: 'call' | 'started' | undefined
  /** The admission it is nested in, or a root caller. */
  inside: Admission | Caller
}>

/** What a launch whose run is `holder: 'started'` returns: the process its grants pass to. */
export type StartedProcess = Readonly<{ pid: number }>
