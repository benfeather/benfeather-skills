import { existsSync } from 'node:fs'
import { join } from 'node:path'

import { atomicJson, ToolError } from 'dev-runtime'
import { z } from 'zod'

import { projectConfigSchema } from '../core/config.ts'
import { define } from '../core/operations.ts'

/** The folders a checkout's tools regenerate, which merge leaves out of scratch. */
export const generatedFolders: readonly string[] = [
  '.godot',
  '.fallow',
  'node_modules',
  'build',
  '.direnv',
  'android',
]

define({
  name: 'init',
  description:
    'Write a godot-dev.json project profile holding the portable defaults, for a project that has none; it never overwrites one.',
  schema: z.object({}).strict(),
  exclusive: true,
  handler: (ctx) => {
    const path = join(ctx.ws.root, 'godot-dev.json')
    if (existsSync(path))
      throw new ToolError(
        'DESTINATION_EXISTS',
        'godot-dev.json already exists; edit it using the published schema.',
      )
    const profile = projectConfigSchema.parse({})
    atomicJson(path, profile)
    return {
      profile: path,
      next: 'Run godot-dev doctor. Configure optional scenarios, and asset pipelines when needed.',
    }
  },
})
