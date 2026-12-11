import { present } from '../core/narrow.ts'
import { stagedGit } from './staged-git.ts'

/** One entry of an index: its mode, the object it records and its path. */
export type IndexEntry = Readonly<{ mode: string; object: string; path: string }>

/**
 * The entries of a private index, including links and the commits gitlinks pin.
 * @param root - The root folder.
 * @returns The entries of a private index, including links and the commits gitlinks pin.
 */
export function indexEntries(root: string): readonly IndexEntry[] {
  const output = stagedGit(
    root,
    ['ls-files', '--stage', '-z'],
    'Check the index with git status, then commit again.',
  )
  return output
    .split('\0')
    .filter(Boolean)
    .map((entry) => {
      const tab = entry.indexOf('\t')
      const [mode, object] = entry.slice(0, tab).split(' ')
      return {
        mode: present(mode, "an index entry's mode"),
        object: present(object, "an index entry's object"),
        path: entry.slice(tab + 1),
      }
    })
}
