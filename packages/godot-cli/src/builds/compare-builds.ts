import {
  cpSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { join, resolve } from 'node:path'

import { ToolError, requireSuccess, run } from 'dev-runtime'
import { z } from 'zod'

import { localPath, workspace } from '../core/context.ts'
import { withGpuTurn } from '../core/gpu-turn.ts'
import { leaseHandover } from '../core/locks.ts'
import { define, type Context, jobOf } from '../core/operations.ts'
import { contactSheet } from '../engine/visuals.ts'
import { scratchAdd, scratchRemove, type ScratchTree } from './worktrees.ts'

/** A file copied into the older tree, and what it held before, to put back afterwards. */
interface CopiedFile {
  readonly destination: string
  readonly before: Buffer | null
}

/** What a comparison runs once each tree has its copied files. */
interface Comparison {
  readonly output: string
  readonly forward: readonly string[]
  readonly keep: boolean
  readonly native: boolean
}

function retainedTree(keep: boolean, tree: ScratchTree): string | null {
  return keep || tree.reused ? tree.path : null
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

/** Copies each file into the tree, telling copied about each as it goes, so a failure undoes them. */
function copyComparisonInputs(
  ctx: Context,
  treePath: string,
  paths: readonly string[],
  copied: (file: CopiedFile) => void,
): void {
  for (const path of paths) {
    const source = localPath(ctx.ws, path, true)
    if (!statSync(source).isFile())
      throw new ToolError('INVALID_ARGUMENT', '--copy accepts files, not directories.')
    const destination = localPath(workspace(treePath), path)
    copied({
      destination,
      before: existsSync(destination) ? readFileSync(destination) : null,
    })
    mkdirSync(resolve(destination, '..'), { recursive: true })
    cpSync(source, destination)
  }
}

function restoreCopies(copied: readonly CopiedFile[]): void {
  for (const item of copied.toReversed()) {
    if (item.before === null) rmSync(item.destination, { force: true })
    else writeFileSync(item.destination, item.before)
  }
}

/**
 * Runs the capture command in this tree and in the older one, then pairs their shots in a sheet.
 * The capture holds this operation's checkout lease, so a godot-dev capture doesn't wait on it.
 */
async function captureAndCompare(ctx: Context, input: Comparison, tree: ScratchTree) {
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
    images,
    columns: 2,
    names: false,
    native: input.native,
  })
  return {
    output,
    pairs: images.length / 2,
    worktree: retainedTree(input.keep, tree),
  }
}

define({
  name: 'image compare-builds',
  description:
    "Run one capture command in this tree and in a scratch worktree of an older commit, then pair the screenshots of the same name in a labelled contact sheet; for before-and-after looks. The capture runs under this checkout's lease, so a godot-dev command works; one drawing on the GPU (engine run --render gpu, scene shot, scene movie or scene trace --render gpu, a scenario that takes shots) needs --mode gpu, which takes the machine's GPU lease ahead of the checkout lease and hands it down, and fails GPU_NOT_INHERITED without it (it would wait for the GPU holding this checkout). That GPU wait can outlast a shell's foreground timeout: start a --mode gpu comparison with job start and follow it with job wait. E.g. `godot-dev image compare-builds <ref> .tmp/compare --copy .tmp/shots.gd -- godot-dev scenario run .tmp/shots.gd --alone --out @OUT@ -- --dev --seed 1`.",
  schema: z
    .object({
      ref: z.string().describe('The older commit to compare with.'),
      out: z.string().describe('A new folder for both sets of shots and sheet.png.'),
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
    const output = localPath(ctx.ws, input.out)
    if (existsSync(output))
      throw new ToolError(
        'DESTINATION_EXISTS',
        'Use a unique output folder for comparison evidence.',
      )
    // The GPU comes before the checkout lease, which waiting for it sets down; both captures then
    // inherit it through the context's environment.
    return withGpuTurn(
      ctx,
      input.mode,
      { env: ctx.env, signal: ctx.signal, operation: 'image compare-builds' },
      async (gpuEnv) => {
        const drawn = { ...ctx, env: { ...ctx.env, ...gpuEnv } }
        const tree = await scratchAdd(drawn, input.ref)
        const copied: CopiedFile[] = []
        try {
          copyComparisonInputs(drawn, tree.path, input.copy, (file) => {
            copied.push(file)
          })
          return await captureAndCompare(drawn, { ...input, output }, tree)
        } finally {
          if (!input.keep) {
            restoreCopies(copied)
            if (!tree.reused) await scratchRemove(drawn, tree.path)
          }
        }
      },
    )
  },
})
