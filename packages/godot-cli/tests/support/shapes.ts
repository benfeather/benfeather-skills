// Values the tests read untyped (a child's JSON, a caught error) checked into the types they hold.
import type { Result } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import type { Plan } from '../../src/scenario/plan.ts'

/** An operation's result, as the command line prints it with --json. */
export const resultShape: z.ZodType<Result> = z.object({
  version: z.literal(1),
  ok: z.boolean(),
  operation: z.string().nullable(),
  jobId: z.string().nullable(),
  data: z.unknown(),
  error: z
    .object({ code: z.string(), message: z.string(), details: z.unknown(), retryable: z.boolean() })
    .nullable(),
})

/**
 * `value` as an instance of `type`, or a failure naming what it was instead.
 * @param type - The class it should be an instance of.
 * @param value - The value, such as a caught error.
 * @returns The value, typed as the instance.
 */
export function instance<T>(type: abstract new (...args: never[]) => T, value: unknown): T {
  if (value instanceof type) return value
  throw new TypeError(`Expected a ${type.name}, got ${String(value)}.`)
}

// A plan as scenario run --plan gives it, told by the fields every plan has.
const planShape = z.custom<Plan>(
  (value) =>
    z
      .looseObject({ name: z.string(), args: z.array(z.string()), timeout: z.number() })
      .safeParse(value).success,
)

/**
 * The plans scenario run --plan gave as its data.
 * @param data - The result's data.
 * @returns The plans.
 */
export const plansOf = (data: unknown): Plan[] => z.array(planShape).parse(data)
