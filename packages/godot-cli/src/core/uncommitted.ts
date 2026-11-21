import { git } from 'dev-runtime'

/**
 * The files the checkout at root holds that its HEAD lacks: untracked files git doesn't ignore,
 * unstaged edits, and staged ones, each checked on its own (a staged edit whose file is restored on
 * disk differs from HEAD only in the index). During a merge, `pending` leaves out the edits, which
 * are the merge's resolution.
 */
export function uncommittedFiles(root: string, pending = false): string[] {
  const names = (args: readonly string[]) => git(root, args).split('\n').filter(Boolean)
  const untracked = names(['ls-files', '--others', '--exclude-standard'])
  if (pending) return untracked
  const unstaged = names(['diff', '--name-only', '--no-renames'])
  const staged = names(['diff', '--cached', '--name-only', '--no-renames'])
  return [...new Set([...staged, ...unstaged, ...untracked])]
}
