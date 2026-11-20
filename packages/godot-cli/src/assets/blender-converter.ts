import { ToolError, requireSuccess, run } from 'dev-runtime'

import { z, type Context, jobOf } from '../core/operations.ts'

/** The line `blender-dev --json` prints: its result, as godot-dev's own. */
const blenderResult = z.object({
  ok: z.boolean(),
  data: z.unknown(),
  error: z.object({ code: z.string(), message: z.string(), details: z.unknown() }).nullable(),
})

/** A converter's limit, as GDScript's: blender-dev stops it itself, a grace before run() would. */
const timeoutS = 600

const quote = (word: string) =>
  /^[\w@%+=:,./-]+$/u.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`

/** The last line of `output` that is blender-dev's JSON result, if any is. */
function lastResult(output: string): z.output<typeof blenderResult> | undefined {
  for (const line of output.trimEnd().split('\n').toReversed()) {
    if (!line.startsWith('{')) continue
    try {
      const parsed = blenderResult.safeParse(JSON.parse(line))
      if (parsed.success) return parsed.data
    } catch {
      // Blender's own output may hold a line that only starts like JSON.
    }
  }
  return undefined
}

/**
 * Runs a Blender converter at `path` (`script` from the checkout's root) with `blender-dev run`, so
 * it takes the engine pool's slot, the memory cap and the GPU rules Blender runs share. Returns
 * blender-dev's data; a failed run throws blender-dev's own error code, and a missing blender-dev
 * throws `BLENDER_DEV_NOT_FOUND`, naming the command to run instead.
 */
export async function runBlenderConverter(
  ctx: Context,
  path: string,
  input: Readonly<{ script: string; forward: readonly string[] }>,
): Promise<unknown> {
  if (Bun.which('blender-dev', { PATH: ctx.env['PATH'] ?? '' }) === null) {
    const command = ['blender-dev', 'run', input.script, '--', ...input.forward].map((word) =>
      quote(word),
    )
    throw new ToolError(
      'BLENDER_DEV_NOT_FOUND',
      `This converter imports Blender's modules, so it runs through blender-dev, which is not on the PATH. Install it, or run: ${command.join(' ')}`,
    )
  }
  const argv = ['blender-dev', '--json', '--timeout', String(timeoutS), 'run', path, '--']
  const result = await run([...argv, ...input.forward], {
    cwd: ctx.ws.root,
    env: ctx.env,
    signal: ctx.signal,
    log: jobOf(ctx).log('asset_converter'),
    timeoutMs: (timeoutS + 30) * 1000,
  })
  const answer = lastResult(result.output)
  if (answer === undefined) return requireSuccess(result)
  if (answer.error !== null)
    throw new ToolError(
      answer.error.code,
      `blender-dev run: ${answer.error.message}`,
      answer.error.details,
    )
  return answer.data
}
