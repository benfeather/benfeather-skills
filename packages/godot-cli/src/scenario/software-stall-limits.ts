/**
 * How long a copy drawn in software may stall before its scenario's first step: one frame (a hitch)
 * may take `hitchMs`, as one long shader compile can, but a second hitch over it, or hitches
 * summing over `totalMs`, mean llvmpipe is building a scene too large for it (a large level's build
 * has logged frames of 100 s), and the run would only time out minutes later.
 */
export const softwareStallLimits = { hitchMs: 30_000, totalMs: 90_000 } as const
