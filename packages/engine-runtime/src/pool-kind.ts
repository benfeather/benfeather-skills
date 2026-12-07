/** What a launch waits for: engine slots, the GPU lease, or engine memory (slot-pool.ts). */
export type PoolKind = 'engine' | 'gpu' | 'memory'
