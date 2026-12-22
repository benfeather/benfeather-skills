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
 * @param at - The checkout it runs in, or a folder of it.
 * @param name - The name.
 * @param input - The input.
 * @returns What it gives.
 */
export async function operationWorkspace(
  at: string | Workspace,
  name: string,
  input: unknown,
): Promise<Readonly<{ ws: Workspace; staged: boolean }>> {
  assertBun(Bun.version)
  const ws = typeof at === 'string' ? workspace(at) : at
  const staged =
    name === 'verify' && ws.gitRoot !== null && stagedGateInput.safeParse(input).success
  if (staged) assertContained(ws.root, relative(ws.root, ws.state))
  else await loadExtensions(ws)
  return { ws, staged }
}
