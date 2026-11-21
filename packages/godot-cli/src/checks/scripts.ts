import { requireSuccess, run } from 'dev-runtime'

import { config } from '../core/config.ts'
import { define } from '../core/operations.ts'
import { formatFiles } from '../format/format.ts'
import { bareLoad } from './bare-load.ts'
import { selectFiles } from './checks.ts'
import { scriptInput, typeCheck } from './type-check.ts'
import { assertGameClock } from './wall-clock.ts'

define({
  name: 'check scripts',
  description:
    'Format, lint (wall-clock reads under policies.wallClock included) and type-check the given GDScript files, those changed (--changed) or those changed since a commit (--since REF, as test --since takes it) (a draft in .tmp/ included), then compile the tests bare, as the gate would. Run it on every script you edit.',
  schema: scriptInput,
  positional: ['files'],
  job: true,
  exclusive: true,
  dev: true,
  handler: async (ctx, input) => {
    const paths = selectFiles(ctx.ws, input, (p) => p.endsWith('.gd'))
    if (paths.length === 0) return { result: 'PASS: no GDScript to check', scripts: 0 }
    await formatFiles(ctx, { files: paths, changed: false, check: false })
    requireSuccess(
      await run([...config(ctx.ws).format.lint, ...paths], {
        cwd: ctx.ws.root,
        env: ctx.env,
        signal: ctx.signal,
      }),
    )
    assertGameClock(ctx.ws, paths)
    const types = await typeCheck(ctx, paths)
    // A test that names an autoload's class compiles in the editor but not in a bare `-s` run.
    await bareLoad(ctx, [])
    // A pass says so, as verify does, rather than leaving the reader to inspect the job.
    return { result: 'PASS: formatted, linted, type-checked and bare-loaded', ...types }
  },
})
