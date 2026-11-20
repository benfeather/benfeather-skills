import { realpathSync } from 'node:fs'
import { relative } from 'node:path'

import { localPath } from '../core/context.ts'
import type { Context } from '../core/operations.ts'

/** A scene file, by its real path on disk and its res:// path. */
export type SceneFile = {
  readonly file: string
  readonly res: string
}

/** The scene at `path` inside the checkout, by its real path and its res:// path. */
export function sceneFile(ctx: Context, path: string): SceneFile {
  const file = localPath(ctx.ws, path, true)
  return { file: realpathSync(file), res: `res://${relative(ctx.ws.root, file)}` }
}
