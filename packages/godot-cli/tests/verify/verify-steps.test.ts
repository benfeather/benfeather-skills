// A project's extension adds a step to verify's gate with defineVerifyStep.
import { git } from 'dev-runtime'
import { afterAll, expect, it } from 'vitest'

import type { StepResult } from '../../src/verify/step-cases.ts'
import { builtInStepNames, defineVerifyStep } from '../../src/verify/verify-steps.ts'
import { fixture } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { passCheckout } from '../support/pass-fixture.ts'

// The step passes while its checked file says so, as a project's unit tests pass or fail.
// Written as oxfmt's defaults lay it out, since the gate's format step checks it.
const extension = `import { defineVerifyStep, run } from "godot-dev";
defineVerifyStep({
  name: "fixture tests",
  when: ["checks/**/*.py"],
  run: (ctx) =>
    run(["grep", "-q", "passes", "checks/unit/case.py"], { cwd: ctx.ws.root, env: ctx.env }),
});
`

/**
 * A committed checkout whose profile loads the extension, with a passing checked file. One serves
 * every test: an extension's steps are defined once a process, as the CLI loads it.
 */
function project() {
  const { f, env } = passCheckout(fixture)
  f.write('extension.ts', extension)
  f.write('checks/.gdignore', '')
  f.write('checks/unit/case.py', '# passes\n')
  f.write(
    'godot-dev.json',
    '{ "version": 1, "devShell": "none", "extensions": ["extension.ts"] }\n',
  )
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Extension'])
  const verify = async (input: object) => {
    const result = await inProcess(f.ws.root, 'verify', { noGodot: true, ...input }, env)
    const data = result.data as { steps?: StepResult[]; reused?: unknown } | null
    const details = result.error?.details as { steps?: StepResult[] } | null | undefined
    const steps = data?.steps ?? details?.steps ?? []
    return {
      result,
      steps,
      reused: data?.reused,
      step: steps.find((s) => s.step === 'fixture tests'),
    }
  }
  return { f, verify }
}

const { f, verify } = project()
afterAll(() => {
  f.close()
})

it('a full verify runs the project step beside the built-in ones, timed, and fails the gate when it fails', async () => {
  f.write('checks/unit/case.py', '# passes\n')
  const pass = await verify({})
  expect(pass.result.ok).toBe(true)
  expect(pass.step?.ok).toBe(true)
  expect(pass.step?.seconds).toBeGreaterThanOrEqual(0)
  // Every other step a full static gate reports is one a project step may not be named after.
  const others = pass.steps.filter((s) => s !== pass.step).map((s) => s.step)
  expect(others.every((name) => builtInStepNames.has(name))).toBe(true)
  f.write('checks/unit/case.py', '# fails\n')
  const fail = await verify({})
  expect(fail.result).toMatchObject({ ok: false, error: { code: 'VERIFY_FAILED' } })
  expect(fail.result.error?.message).toContain('fixture tests')
  expect(fail.step).toMatchObject({ ok: false, error: { code: 'PROCESS_FAILED' } })
})

it('under staged the project step runs only when a path its globs match is staged', async () => {
  f.write('checks/unit/case.py', '# passes\n')
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Reset'])
  f.write('README.md', '# Edited\n')
  git(f.ws.root, ['add', 'README.md'])
  const unmatched = await verify({ staged: true })
  expect(unmatched.result.ok).toBe(true)
  expect(unmatched.step).toBeUndefined()
  f.write('checks/unit/case.py', '# passes still\n')
  git(f.ws.root, ['add', 'checks/unit/case.py'])
  expect((await verify({ staged: true, fresh: true })).step).toMatchObject({ ok: true })
  expect((await verify({ files: ['README.md'] })).step).toBeUndefined()
})

it('a pass is not reused once a file the project step checks changes', async () => {
  f.write('checks/unit/case.py', '# passes, kept\n')
  // Whole results, so a miss shows whether the rerun failed (its error) or judged anew (its steps).
  const kept = await verify({})
  expect(kept.result).toMatchObject({ ok: true })
  expect((await verify({})).result).toMatchObject({
    ok: true,
    data: { reused: { job: kept.result.jobId } },
  })
  f.write('checks/unit/case.py', '# passes, edited\n')
  const edited = await verify({})
  expect(edited.reused).toBeUndefined()
  expect(edited.step).toMatchObject({ ok: true })
})

it("a project step can't take a built-in step's name or another project step's", () => {
  const run = (): undefined => {}
  expect(() => {
    defineVerifyStep({ name: 'lint', when: [], run })
  }).toThrow(expect.objectContaining({ code: 'DUPLICATE_STEP' }))
  defineVerifyStep({ name: 'fixture twice', when: [], run })
  expect(() => {
    defineVerifyStep({ name: 'fixture twice', when: [], run })
  }).toThrow(/already has a step named fixture twice/u)
})
