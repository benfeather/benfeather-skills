import { requireSuccess, run } from 'dev-runtime'

import { refuseNamedWith } from '../change/flags.ts'
import { selectByChange } from '../change/select.ts'
import { targets } from '../change/targets.ts'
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
    'Format, lint (wall-clock reads under policies.wallClock included) and type-check the given GDScript files, or those a change reaches (--changed, or --since REF as test --since takes it: the changed scripts Godot loads, or every script for a change that reaches everything, such as a deleted script) (a draft in .tmp/ included), then compile the tests bare, as the gate would. Run it on every script you edit.',
  schema: scriptInput,
  positional: ['files'],
  job: true,
  exclusive: true,
  dev: true,
  handler: async (ctx, input) => {
    refuseNamedWith(input.files.length > 0, input, 'files')
    const selection = selectByChange(ctx, input, targets.scripts)
    const paths = selection?.names ?? selectFiles(ctx.ws, input, (p) => p.endsWith('.gd'))
    const note = selection === undefined ? {} : { note: `checks ${selection.line}` }
    if (paths.length === 0) return { result: 'PASS: no GDScript to check', scripts: 0, ...note }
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
    return { result: 'PASS: formatted, linted, type-checked and bare-loaded', ...types, ...note }
  },
})
