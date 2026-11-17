import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'

import { config } from '../core/config.ts'
import { define } from '../core/operations.ts'
import { fullOutput, type ProcessResult, requireSuccess, run } from '../core/process.ts'
import { bareLoad } from './bare-load.ts'
import { selectFiles } from './checks.ts'
import { formatFiles } from './format.ts'
import { scriptInput, typeCheck } from './type-check.ts'
import { assertGameClock } from './wall-clock.ts'

/**
 * Requires the lint to pass. Its failure names each over-long `func` line: gdscript-formatter
 * 0.27.0 measures a signature without its return type, so it joins a wrapped one past the limit.
 */
export function requireLint(result: Readonly<ProcessResult>, root: string): void {
  try {
    requireSuccess(result)
  } catch (error) {
    const joined = [...fullOutput(result).matchAll(/^(.+?):(\d+): .*\(max-line-length\)$/gmu)]
      .filter(([, path = '', line = '']) =>
        /^\s*(static\s+)?func\s/u.test(
          readFileSync(resolve(root, path), 'utf8').split('\n')[Number(line) - 1] ?? '',
        ),
      )
      .map(([, path, line]) => `${path}:${line}`)
    if (error instanceof Error && joined.length > 0)
      error.message += `; the formatter joined the signature at ${joined.join(', ')} past the line limit, as it measures one without its return type: shorten it, or move a parameter into a method of its own`
    throw error
  }
}

define({
  name: 'check scripts',
  description:
    'Format, lint (wall-clock reads under policies.wallClock included) and type-check the given or changed GDScript files (a draft in .tmp/ included), then compile the tests bare, as the gate would. Run it on every script you edit.',
  schema: scriptInput,
  positional: ['files'],
  job: true,
  exclusive: true,
  dev: true,
  handler: async (ctx, input) => {
    const paths = selectFiles(ctx.ws, input, (p) => p.endsWith('.gd'))
    if (paths.length === 0) return { result: 'PASS: no GDScript to check', scripts: 0 }
    await formatFiles(ctx, { files: paths, changed: false, check: false })
    requireLint(
      await run([...config(ctx.ws).format.lint, ...paths], {
        cwd: ctx.ws.root,
        env: ctx.env,
        signal: ctx.signal,
      }),
      ctx.ws.root,
    )
    assertGameClock(ctx.ws, paths)
    const types = await typeCheck(ctx, paths)
    // A test that names an autoload's class compiles in the editor but not in a bare `-s` run.
    await bareLoad(ctx, [])
    // A pass says so, as verify does, rather than leaving the reader to inspect the job.
    return { result: 'PASS: formatted, linted, type-checked and bare-loaded', ...types }
  },
})
