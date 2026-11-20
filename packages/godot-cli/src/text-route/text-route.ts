// scene replace-instance's route with no editor open: edit the .tscn's instance reference, keeping
// the instance's transform, and write it whole unless an editor opened or the scene changed.

import { mkdirSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join, relative } from 'node:path'

import { atomicText, ToolError, type Workspace } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { editorOpen } from '../editor/open.ts'
import { ignoreGenerated } from '../engine/godot.ts'
import type { Preflight } from '../scene/preflight.ts'
import { lostPaths } from './lost-paths.ts'
import { replaceInstanceText } from './replace-instance-text.ts'
import { rootTransform } from './root-transform.ts'

/** The text route's result, as the operation reports it. */
export type TextRoute = {
  readonly route: 'text'
  readonly previous: string
  readonly instance: string
  readonly paths: readonly string[]
  readonly lost: readonly string[] | 'unknown'
  readonly unknownPaths?: readonly string[]
  readonly transform: 'preserved' | 'unknown'
}

function unverified(
  ctx: Readonly<Context>,
  scene: Preflight['scene'],
  target: Preflight['target'],
  file: string,
): ToolError {
  const name = isAbsolute(file) ? `res://${relative(realpathSync(ctx.ws.root), file)}` : file
  return new ToolError(
    'SCENE_CYCLE_UNVERIFIED',
    `Can't check that ${target.res} doesn't depend on ${scene.res}: ${name} is a binary resource (.scn or .res), or missing from this checkout. Open the editor, whose route checks it, and retry.`,
  )
}

// A scratch folder on the checkout's filesystem that git and Godot both ignore.
function scratchFolder(ctx: Readonly<Context>): string {
  const folder = join(ctx.ws.root, '.tmp')
  mkdirSync(folder, { recursive: true })
  ignoreGenerated(ctx)
  return join(folder, 'scene-replace')
}

const liveDeps = { editorOpen }

/**
 * Points the instanced node at the new scene in the .tscn, and reports what the new scene lacks.
 *
 * @param deps - Whether an editor holds the checkout, asked last before the write.
 * @throws ToolError INVALID_ARGUMENT for a scene that isn't a .tscn, SCENE_CYCLE_UNVERIFIED when
 *   the cycle check couldn't read every dependency, and SCENE_CHANGED when the scene changed or an
 *   editor opened before the write.
 */
export function textRoute(
  ctx: Readonly<Context>,
  input: Readonly<Preflight & { node: string }>,
  deps: Readonly<{ editorOpen: (ws: Workspace) => boolean }> = liveDeps,
): TextRoute {
  const { scene, node, target, lookup, cycle } = input
  const text = lookup.read(scene.file)
  if (text === null)
    throw new ToolError('INVALID_ARGUMENT', scene.res + ' is not a text scene (.tscn).')
  if (cycle.kind === 'unknown') throw unverified(ctx, scene, target, cycle.file)
  const kept = rootTransform(text, node, { source: scene.file, target: target.file }, lookup)
  const edit = replaceInstanceText(kept.text, node, target.res, lookup.uid(target.file))
  const paths = lostPaths(target.file, edit.paths, lookup)
  atomicText(scene.file, edit.text, {
    scratch: scratchFolder(ctx),
    precondition: () => {
      if (deps.editorOpen(ctx.ws) || readFileSync(scene.file, 'utf8') !== text)
        throw new ToolError(
          'SCENE_CHANGED',
          'The scene changed or an editor opened during the text edit. Retry the operation.',
        )
    },
  })
  return {
    route: 'text',
    previous: edit.previous,
    instance: target.res,
    paths: edit.paths,
    lost: lookup.read(target.file) === null ? 'unknown' : paths.lost,
    ...(paths.unknownPaths.length === 0 ? {} : { unknownPaths: paths.unknownPaths }),
    transform: kept.transform,
  }
}
