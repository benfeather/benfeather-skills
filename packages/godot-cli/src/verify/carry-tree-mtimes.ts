import type { Workspace } from 'dev-runtime'

import { godotPool } from '../core/engine-limits.ts'
import { carryMtimes } from './carry-mtimes.ts'
import { indexEntries } from './index-entries.ts'
import { restatIndex } from './restat-index.ts'

const regularFile = /^100(?:644|755)$/u

/**
 * Gives a staged tree's files their checkout copies' times where the bytes are proven the same
 * (carryMtimes), comparing as many at once as the engine pool has slots, then records the new stat
 * data in the tree's index so git there still reads no file.
 */
export async function carryTreeMtimes(ws: Workspace, tree: string): Promise<void> {
  const paths = indexEntries(tree)
    .filter(({ mode }) => regularFile.test(mode))
    .map(({ path }) => path)
  await carryMtimes({ source: ws.root, target: tree, paths, workers: godotPool(ws).size })
  restatIndex(tree)
}
