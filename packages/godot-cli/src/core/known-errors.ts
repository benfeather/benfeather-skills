// The engine errors a project's profile names as known (engine.knownErrors), such as ones an add-on
// logs whenever it registers: exact lines, each with its reason, which fail no operation.
import { z } from 'zod'

/** Engine.knownErrors: each an exact `ERROR:` line and why the project can't fix it. */
export const knownErrorsSchema = z
  .array(
    z
      .object({
        line: z
          .string()
          .regex(/^ERROR: \S(?:.*\S)?$/u, 'the whole line as Godot prints it, starting "ERROR: "')
          .describe(
            "The whole line as Godot prints it, starting `ERROR: `; not its `at:` line. A SCRIPT ERROR can't be named.",
          ),
        reason: z
          .string()
          .regex(/\S/u, 'say why the line is expected')
          .describe("Why the project can't fix it, with the upstream issue."),
      })
      .strict(),
  )
  .default([])
  .describe(
    "Engine errors the project knows about and can't fix, such as ones an add-on logs whenever it registers. Every operation that fails on an engine error passes over these exact lines, and fails on any other; import lists them as warnings, and each run's log keeps them. Default none.",
  )

/** The engine errors a project names as known. */
export type KnownErrors = Readonly<z.output<typeof knownErrorsSchema>>

/**
 * Whether the project names this line of Godot's output as a known error.
 * @param line - The line, without colour codes.
 * @param known - The profile's engine.knownErrors.
 * @returns Whether the line, its trailing space aside, is exactly one of them.
 */
export function isKnownError(line: string, known: KnownErrors): boolean {
  return known.some((error) => error.line === line.trimEnd())
}

/**
 * Godot's output as a verdict reads it: without the errors the project knows about.
 * @param text - The output, without colour codes.
 * @param known - The profile's engine.knownErrors.
 * @returns The output less those lines.
 */
export function withoutKnownErrors(text: string, known: KnownErrors): string {
  if (known.length === 0) return text
  return text
    .split('\n')
    .filter((line) => !isKnownError(line, known))
    .join('\n')
}
