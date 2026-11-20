import { z } from '../core/operations.ts'

/** The results of a batch of bridge calls, each by its tool's name. */
export const callResults = z.array(
  z.looseObject({
    name: z.string(),
    result: z.looseObject({ content: z.array(z.looseObject({ text: z.string() })) }).optional(),
  }),
)
