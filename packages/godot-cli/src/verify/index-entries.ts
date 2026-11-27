import { stagedGit } from './staged-git.ts'

/** The entries of a private index, including links and the commits gitlinks pin. */
export function indexEntries(
  root: string,
): readonly Readonly<{ mode: string; object: string; path: string }>[] {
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
      const [mode = '', object = ''] = entry.slice(0, tab).split(' ')
      return { mode, object, path: entry.slice(tab + 1) }
    })
}
