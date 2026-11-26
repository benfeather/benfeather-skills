import { existsSync, mkdirSync, readdirSync } from 'node:fs'
import { join } from 'node:path'

import { ToolError, requireSuccess, run } from 'dev-runtime'
import { z } from 'zod'

import { withGpuTurn } from '../core/gpu-turn.ts'
import { leaseHandover } from '../core/locks.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { contactSheet } from '../engine/visuals.ts'
import { outputPath, overwriteField } from '../output/output-path.ts'
import { inOlderTree } from './older-tree.ts'

/** What a comparison runs once each tree has its copied files. */
interface Comparison {
  readonly output: string
  readonly overwrite: boolean
  readonly forward: readonly string[]
  readonly native: boolean
}

function pairedImages(after: string, before: string, revision: string): string[] {
  const images: string[] = []
  for (const shot of readdirSync(after, { recursive: true })
    .map(String)
    .filter((p) => p.endsWith('.png')))
    if (existsSync(join(before, shot)))
      images.push(
        `${join(after, shot)}=current: ${shot}`,
        `${join(before, shot)}=${revision}: ${shot}`,
      )
  return images
}

/**
 * Runs the capture command in this tree and in the older one, then pairs their shots in a sheet.
 * The capture holds this operation's checkout lease, so a godot-dev capture doesn't wait on it.
 */
async function captureAndCompare(
  ctx: Context,
  input: Comparison,
  tree: Readonly<{ path: string; sha: string }>,
): Promise<{ output: string; pairs: number }> {
  const { output } = input
  const env = { ...ctx.env, ...leaseHandover(join(ctx.ws.state, 'locks/workspace')) }
  const before = join(output, tree.sha.slice(0, 10))
  const after = join(output, 'current')
  mkdirSync(before, { recursive: true })
  mkdirSync(after, { recursive: true })
  for (const [cwd, dir] of [
    [ctx.ws.root, after],
    [tree.path, before],
  ] as const)
    requireSuccess(
      await run(
        input.forward.map((part) => part.replaceAll('@OUT@', dir)),
        {
          cwd,
          env,
          signal: ctx.signal,
          timeoutMs: 600000,
          log: jobOf(ctx).log(`capture_${cwd === ctx.ws.root ? 'current' : 'before'}`),
        },
      ),
    )
  const images = pairedImages(after, before, tree.sha.slice(0, 10))
  if (images.length === 0)
    throw new ToolError('NO_MATCHING_IMAGES', 'The captures produced no matching PNG names.')
  await contactSheet(ctx, {
    out: join(output, 'sheet.png'),
    overwrite: input.overwrite,
    images,
    columns: 2,
    names: false,
    native: input.native,
  })
  return {
    output,
    pairs: images.length / 2,
  }
}

define({
  name: 'image compare-builds',
  description:
    "Run one capture command in this tree and in a scratch worktree of an older commit, then pair the screenshots of the same name in a labelled contact sheet; for before-and-after looks. The capture runs under this checkout's lease, so a godot-dev command works; one drawing on the GPU (engine run --render gpu, scene shot, scene movie or scene trace --render gpu, a scenario that takes shots) needs --mode gpu, which takes the machine's GPU lease ahead of the checkout lease and hands it down, and fails GPU_NOT_INHERITED without it (it would wait for the GPU holding this checkout). That GPU wait can outlast a shell's foreground timeout: start a --mode gpu comparison with job start and follow it with job wait. E.g. `godot-dev image compare-builds <ref> .tmp/compare --copy .tmp/shots.gd -- godot-dev scenario run .tmp/shots.gd --alone --out @OUT@ --seed 1 -- --dev`.",
  schema: z
    .object({
      ref: z.string().describe('The older commit to compare with.'),
      out: z
        .string()
        .describe(
          "The folder for both sets of shots (current/ and the older commit's) and sheet.png, created: in this checkout or (from a worktree) under the .tmp of the main checkout or a checkout holding this one. One already holding files under a .tmp/ folder is written among; elsewhere it is refused (OUTPUT_EXISTS) unless --overwrite.",
        ),
      overwrite: overwriteField,
      forward: z
        .array(z.string())
        .min(1)
        .describe("The capture command, given after --; @OUT@ becomes each build's shot folder."),
      copy: z
        .array(z.string())
        .default([])
        .describe(
          'Files to copy into the older tree first, such as a scratch driver; default none.',
        ),
      keep: z
        .boolean()
        .default(false)
        .describe('Keep the scratch worktree and copied files; default removes them.'),
      native: z
        .boolean()
        .default(false)
        .describe('Tile the shots at full size; default shrinks them.'),
      mode: z
        .enum(['none', 'gpu'])
        .default('none')
        .describe(
          "none: no GPU lease; gpu: take the machine's GPU lease before this checkout's lease and hold it for both captures, so a capture drawing on the card inherits it. Default none.",
        ),
    })
    .strict(),
  positional: ['ref', 'out'],
  job: true,
  exclusive: true,
  dev: true,
  handler: (ctx, input) => {
    const output = outputPath(ctx, {
      asked: input.out,
      name: 'compare',
      kind: 'folder',
      overwrite: input.overwrite,
    })
    // The GPU comes before the checkout lease, which waiting for it sets down; both captures then
    // inherit it through the context's environment.
    return withGpuTurn(
      ctx,
      input.mode,
      { env: ctx.env, signal: ctx.signal, operation: 'image compare-builds' },
      async (gpuEnv) => {
        const drawn = { ...ctx, env: { ...ctx.env, ...gpuEnv } }
        const { result, worktree } = await inOlderTree(drawn, input, (tree) =>
          captureAndCompare(drawn, { ...input, output }, tree),
        )
        return { ...result, worktree }
      },
    )
  },
})
