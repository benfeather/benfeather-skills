import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, relative } from 'node:path'

import { ToolError, requireSuccess, run } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { define } from '../core/operations.ts'

define({
  name: 'assets move',
  description:
    "Move an asset with git mv, with its .uid and .import sidecars, and point the .import's source_file at the new path. Use it to move a file outside the editor, then run import.",
  schema: z
    .object({
      from: z.string().describe("The asset's current path, relative to the project root."),
      to: z.string().describe('The new path, relative to the project root; it must not exist yet.'),
    })
    .strict(),
  positional: ['from', 'to'],
  exclusive: true,
  job: true,
  handler: async (ctx, input) => {
    const from = localPath(ctx.ws, input.from, true),
      to = localPath(ctx.ws, input.to)
    if (existsSync(to)) throw new ToolError('DESTINATION_EXISTS', `${input.to} exists.`)
    mkdirSync(dirname(to), { recursive: true })
    for (const suffix of ['', '.uid', '.import'])
      if (existsSync(from + suffix))
        requireSuccess(
          // oxlint-disable-next-line eslint/no-await-in-loop -- git mv runs one at a time on the one index
          await run(['git', 'mv', '--', from + suffix, to + suffix], {
            cwd: ctx.ws.root,
            signal: ctx.signal,
          }),
        )
    if (existsSync(to + '.import'))
      writeFileSync(
        to + '.import',
        readFileSync(to + '.import', 'utf8').replaceAll(
          `res://${relative(ctx.ws.root, from)}`,
          `res://${relative(ctx.ws.root, to)}`,
        ),
      )
    return { from: input.from, to: input.to, next: 'Run godot-cli import to refresh references.' }
  },
})
