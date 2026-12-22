// scene placement-audit's input.
import { z } from 'zod'

import { renders } from '../engine/visuals.ts'
import { overwriteField } from '../output/output-path.ts'
import { folderRule } from '../scene/options.ts'
import { sceneFields, timeoutField } from '../scene/stage.ts'

/** What scene placement-audit takes. */
export const auditSchema = z
  .object({
    audit: z.string().describe('The audit file: res://, or its path in the project.'),
    seed: z.coerce
      .number()
      .int()
      .nonnegative()
      .default(0)
      .describe('The seed the scene is built with; default 0.'),
    render: z
      .enum(renders)
      .default('headless')
      .describe(
        "headless (the default), or drawn, software or gpu (on macOS gpu alone): needed only when code places a MultiMesh's copies one at a time, which a headless Godot forgets; the audit says so.",
      ),
    out: z
      .string()
      .optional()
      .describe(
        `The folder for report.json, created; the job's own folder unless given. ${folderRule}`,
      ),
    overwrite: overwriteField,
    allowErrors: sceneFields.allowErrors,
    timeout: timeoutField(900),
  })
  .strict()

/** The audit's input once read. */
export type AuditInput = z.infer<typeof auditSchema>
