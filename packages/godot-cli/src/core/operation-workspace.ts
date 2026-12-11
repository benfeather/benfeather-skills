import { relative } from 'node:path'

import type { Workspace } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { assertContained } from '../verify/assert-contained.ts'
import { workspace } from './context.ts'
import { assertBun } from './environment.ts'
import { loadExtensions } from './extensions.ts'

const stagedGateInput = z.object({ staged: z.literal(true) })

/**
 * Resolves the source checkout, deferring extensions until a staged gate has its own tree.
 * @param cwd - The folder it runs in.
 * @param name - The name.
 * @param input - The input.
 * @returns What it gives.
 */
export async function operationWorkspace(
  cwd: string,
  name: string,
  input: unknown,
): Promise<Readonly<{ ws: Workspace; staged: boolean }>> {
  assertBun(Bun.version)
  const ws = workspace(cwd)
  const staged =
    name === 'verify' && ws.gitRoot !== null && stagedGateInput.safeParse(input).success
  if (staged) assertContained(ws.root, relative(ws.root, ws.state))
  else await loadExtensions(ws)
  return { ws, staged }
}
