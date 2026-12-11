// Pinned sources: the files of one git tree, which a check merge starts gives Godot in place of the
// checkout's folders. The checkout's folders also hold what git ignores, which no commit carries;
// the tree's paths name its files and nothing else. Their content is the checkout's: merge proves
// the checkout holds that tree, clean, before and after each check, so each path there is the
// tree's file as git checks it out (an LFS file whole, where git's objects hold its pointer).

import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

const treeVariable = 'GODOT_CLI_PINNED_TREE'

const treeSchema = z.string().regex(/^[0-9a-f]{40,64}$/u)

/**
 * The variables that start a godot-cli run on the tree's files as pinned sources.
 * @param tree - The tree.
 * @returns The variables that start a godot-cli run on the tree's files as pinned sources.
 */
export const pinnedEnv = (tree: string): Record<string, string> => ({ [treeVariable]: tree })

/**
 * The git tree this run was started to judge, or undefined for a run on the checkout as it stands.
 *
 * @param env - The environment it runs under.
 * @returns The git tree this run was started to judge, or undefined for a run on the checkout as it
 *   stands.
 * @throws ToolError INVALID_ARGUMENT when the environment names something other than a tree id.
 */
export function pinnedTree(env: Readonly<Record<string, string | undefined>>): string | undefined {
  const tree = env[treeVariable] ?? ''
  if (tree === '') return undefined
  const parsed = treeSchema.safeParse(tree)
  if (!parsed.success)
    throw new ToolError('INVALID_ARGUMENT', `${treeVariable} is a git tree id: merge sets it.`)
  return parsed.data
}
