import { writeFileSync } from 'node:fs'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { config } from '../core/config.ts'
import { localPath } from '../core/context.ts'
import { present } from '../core/narrow.ts'
import { define } from '../core/operations.ts'
import { unpaced } from './pacing.ts'
import { lateJoinerRisk, recipeSchema, scenarioRecipes } from './recipes.ts'

define({
  name: 'scenario register',
  description:
    'Add or replace a scenario recipe in the manifest from validated JSON, and write the manifest through the formatter the gate checks. Use it once a driver passes as a path with scenario run. It warns when a late-joiner recipe lets fewer peers join before its late marker than the host waits for (the runner passes the peers flag as 1 unless the args give their own), which deadlocks a host that waits for its Crew before logging the marker.',
  schema: z
    .object({
      name: z
        .string()
        .regex(/^[a-z0-9_]+$/u)
        .describe('The name to run it by: lower-case letters, digits and underscores.'),
      recipe: recipeSchema.describe('How the scenario plays.'),
    })
    .strict(),
  exclusive: true,
  handler: async (ctx, input) => {
    localPath(ctx.ws, input.recipe.script, true)
    const recipes = scenarioRecipes(ctx)
    const refused = unpaced({ [input.name]: input.recipe }, config(ctx.ws).scenarios?.pacing)
    if (refused.length > 0) throw new ToolError('SCENARIO_INVALID', `${refused.join('; ')}.`)
    recipes[input.name] = input.recipe
    const manifest = present(config(ctx.ws).scenarios, 'the scenarios config').manifest
    writeFileSync(
      localPath(ctx.ws, manifest),
      JSON.stringify(
        Object.fromEntries(Object.entries(recipes).toSorted((a, b) => a[0].localeCompare(b[0]))),
        null,
        2,
      ) + '\n',
    )
    // Through the formatter the gate's format step checks, so the commit that adds it passes.
    const { formatFiles } = await import('../format/format.ts')
    await formatFiles(ctx, { files: [manifest], changed: false, check: false })
    const risk = lateJoinerRisk(
      input.recipe,
      present(config(ctx.ws).scenarios, 'the scenarios config').peersFlag,
    )
    return {
      registered: input.name,
      formatted: manifest,
      ...(risk === null ? {} : { warning: `Registered, but ${risk}.` }),
    }
  },
})
