// scene bench's input.
import { z } from 'zod'

import { vulkanPinning } from '../engine/visuals.ts'
import { overwriteField } from '../output/output-path.ts'
import { folderRule, resolution } from '../scene/options.ts'
import { timeoutField } from '../scene/stage.ts'

/** What scene bench takes. */
export const benchSchema = z
  .object({
    bench: z.string().describe('The bench file: res://, or its path in the project.'),
    runs: z.coerce
      .number()
      .int()
      .positive()
      .default(5)
      .describe(
        'Times the bench is played, each in a Godot of its own; default 5. Their spread tells a change from noise, so compare needs at least 4 a side.',
      ),
    resolution: resolution
      .default('1920x1080')
      .describe("The offscreen frame's size; default 1920x1080."),
    render: z
      .enum(['gpu', 'software'])
      .default('gpu')
      .describe(
        `gpu (the default) or software, whose times are lavapipe's on the CPU and say nothing of a graphics card. ${vulkanPinning}`,
      ),
    out: z
      .string()
      .optional()
      .describe(
        `The folder for report.json, created; the job's own folder unless given. ${folderRule}`,
      ),
    overwrite: overwriteField,
    timeout: timeoutField(900),
  })
  .strict()

/** The bench's input once read. */
export type BenchInput = z.infer<typeof benchSchema>
