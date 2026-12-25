/** Where agents keep their own notes (worklogs, checkpoints), which are no part of the change. */
const NOTES_PATH = /^diff --git "?a\/\.agents\//u

/**
 * Splits a run's diff into its files, less the agent's notes.
 *
 * @param diff - The diff.
 * @returns Each file's part, from its `diff --git` line on.
 */
export function changedFiles(diff: string): string[] {
  return diff.split(/^(?=diff --git )/mu).filter((file) => file !== '' && !NOTES_PATH.test(file))
}
