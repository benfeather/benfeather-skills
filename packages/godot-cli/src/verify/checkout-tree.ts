import { configureLfs } from './configure-lfs.ts'
import { type IndexEntry, indexEntries } from './index-entries.ts'
import { placeLfs } from './place-lfs.ts'
import { restatIndex } from './restat-index.ts'
import { stagedGit } from './staged-git.ts'

/** Where a snapshot repository's tree comes from, and what git's failure to check it out says. */
export type CheckoutTree = Readonly<{
  /** The checkout the snapshot copies, read only. */
  source: string
  /** The source's common git folder, which holds its LFS store. */
  common: string
  /** The snapshot repository. */
  target: string
  tree: string
  fix: string
  /**
   * Runs on the checked-out files before the private index records their stat data, given the
   * tree's index entries and the OID of each LFS file placed from its object, by path.
   */
  settle: (entries: readonly IndexEntry[], placed: ReadonlyMap<string, string>) => void
}>

/**
 * Checks a tree out into a snapshot repository at no more cost than the source's own checkout: LFS
 * files share their objects' blocks, and the private index records the result, so git in the
 * snapshot sees no change without reading a file.
 *
 * @param checkoutTree - The checkout tree.
 * @param checkoutTree.source - The source.
 * @param checkoutTree.common - The common.
 * @param checkoutTree.target - The target.
 * @param checkoutTree.tree - The tree.
 * @param checkoutTree.fix - The fix.
 * @param checkoutTree.settle - The settle.
 * @throws ToolError GIT_FAILED naming git's words and `fix`, or `git lfs fetch` for a missing
 *   object.
 */
export function checkoutTree({ source, common, target, tree, fix, settle }: CheckoutTree): void {
  const store = configureLfs(source, common, target)
  // With git-lfs installed, the pointers go out unfiltered and placeLfs replaces them: git-lfs,
  // even skipping smudge, would hardlink each object into the private store from the checkout's,
  // changing its ctime. Without it, the required filter fails as in the checkout. A one-file
  // version 2 index is what restatIndex rewrites.
  const unfiltered =
    store === undefined
      ? []
      : ['-c', 'filter.lfs.process=', '-c', 'filter.lfs.smudge=', '-c', 'filter.lfs.required=false']
  stagedGit(target, [...unfiltered, 'read-tree', '--reset', '-u', tree], fix, {
    env: { GIT_INDEX_VERSION: '2' },
  })
  const entries = indexEntries(target)
  const placed = store === undefined ? new Map<string, string>() : placeLfs(target, store, entries)
  settle(entries, placed)
  restatIndex(target)
}
