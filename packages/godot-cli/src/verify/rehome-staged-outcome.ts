import { ToolError } from '@benfeather-skills/engine-runtime'

import { rehomePaths } from './rehome-paths.ts'

/**
 * The error with the tree's paths in its message and details turned to the checkout's.
 * @param error - The error.
 * @param tree - The tree.
 * @param root - The root folder.
 * @returns The error with the tree's paths in its message and details turned to the checkout's.
 */
function rehomeStagedError(error: unknown, tree: string, root: string): unknown {
  if (!(error instanceof Error)) return error
  const message = error.message.replaceAll(tree, root)
  if (!(error instanceof ToolError)) {
    const mapped = new Error(message, { cause: error })
    Object.assign(mapped, rehomePaths(Object.fromEntries(Object.entries(error)), tree, root))
    mapped.name = error.name
    return mapped
  }
  return new ToolError(error.code, message, rehomePaths(error.details, tree, root), {
    cause: error,
    retryable: error.retryable,
  })
}

/**
 * Maps result and error paths as the operation leaves the temporary checkout.
 * @param tree - The tree.
 * @param root - The root folder.
 * @param run - The run.
 * @returns What it gives.
 */
export async function rehomeStagedOutcome(
  tree: string,
  root: string,
  run: () => Promise<unknown>,
): Promise<unknown> {
  try {
    return rehomePaths(await run(), tree, root)
  } catch (error) {
    throw rehomeStagedError(error, tree, root)
  }
}
