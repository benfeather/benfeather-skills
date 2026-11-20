// scene replace-instance's checks before either route runs: the scene and new scene inside the
// checkout, the node an instance in a text scene, and no dependency cycle back to the scene.

import { ToolError } from 'dev-runtime'

import type { Context } from '../core/operations.ts'
import { sceneLookup, type SceneLookup } from '../text-route/scene-lookup.ts'
import { tscnHeaders } from '../tscn/headers.ts'
import { instanceNode } from '../tscn/instance-node.ts'
import { nodeRelativePath } from '../tscn/node-relative-path.ts'
import { checkCycle, type CycleCheck } from './check-cycle.ts'
import { sceneFile, type SceneFile } from './file.ts'

/** The checked scenes, the lookup that found them, and how far the cycle check could read. */
export type Preflight = {
  readonly scene: SceneFile
  readonly target: SceneFile
  readonly lookup: SceneLookup
  readonly cycle: CycleCheck
}

/**
 * Checks the operation's input and walks the new scene's dependencies.
 *
 * @throws ToolError FILE_NOT_FOUND or PATH_OUTSIDE_WORKSPACE for either path, NOT_SCENE for a new
 *   scene that isn't one, NOT_FOUND or NOT_INSTANCE for the node of a text scene, and SCENE_CYCLE.
 */
export function scenePreflight(
  ctx: Context,
  input: Readonly<{ scene: string; node: string; newScene: string }>,
): Preflight {
  const lookup = sceneLookup(ctx.ws)
  const scene = sceneFile(ctx, input.scene)
  const target = sceneFile(ctx, input.newScene)
  if (!/\.(?:tscn|scn)$/u.test(target.file) && !lookup.imported(target.file))
    throw new ToolError(
      'NOT_SCENE',
      `${input.newScene} is not a scene (.tscn, .scn, or imported as a scene).`,
    )
  const text = lookup.read(scene.file)
  if (text !== null) instanceNode(tscnHeaders(text), nodeRelativePath(input.node))
  return { scene, target, lookup, cycle: checkCycle(scene.file, target.file, lookup) }
}
