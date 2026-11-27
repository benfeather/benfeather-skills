import { carryMtimes } from './carry-mtimes.ts'
import { configureLfs } from './configure-lfs.ts'
import { indexEntries } from './index-entries.ts'
import { placeLfs } from './place-lfs.ts'
import { restatIndex } from './restat-index.ts'
import { stagedGit } from './staged-git.ts'

/** Where a snapshot repository's tree comes from, and what git's failure to check it out says. */
export type CheckoutTree = Readonly<{
  /** The checkout the snapshot copies, read only. */
  source: string
  /** The source's common git folder, which holds its LFS store. */
  common: string
  /** The index the tree was written from; undefined for the source's own. */
  index?: string
  /** The snapshot repository. */
  target: string
  tree: string
  fix: string
}>

/**
 * Checks a tree out into a snapshot repository at no more cost than the source's own checkout: LFS
 * files share their objects' blocks, unchanged files keep the source's times, and the private index
 * records the result, so git in the snapshot sees no change without reading a file.
 *
 * @throws ToolError GIT_FAILED naming git's words and `fix`, or `git lfs fetch` for a missing
 *   object.
 */
export function checkoutTree({ source, common, index, target, tree, fix }: CheckoutTree): void {
  const store = configureLfs(source, common, target)
  // git-lfs leaves pointers, which placeLfs replaces; a one-file version 2 index is what
  // restatIndex rewrites.
  stagedGit(target, ['read-tree', '--reset', '-u', tree], fix, {
    env: { GIT_LFS_SKIP_SMUDGE: '1', GIT_INDEX_VERSION: '2' },
  })
  const entries = indexEntries(target)
  const placed = store === undefined ? new Set<string>() : placeLfs(target, store, entries)
  carryMtimes({ source, index, target, entries, placed })
  restatIndex(target)
}
