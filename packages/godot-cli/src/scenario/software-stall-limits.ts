/**
 * How long a copy drawn in software may stall before its scenario's first step: one frame (a hitch)
 * may take `hitchMs`, as one long shader compile can, but a second hitch over it, or hitches of at
 * least `countsMs` summing over `totalMs`, mean llvmpipe is building a scene too large for it (a
 * large level's build has logged frames of 100 s), and the run would only time out minutes later.
 * Only hitches of `countsMs` or more count toward the sum, so it doesn't rest on how short a frame
 * the driver logs as a hitch.
 */
export const softwareStallLimits = { hitchMs: 30_000, countsMs: 5000, totalMs: 90_000 } as const
