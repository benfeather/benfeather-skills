// A project's extension adds a step to verify's gate with defineVerifyStep.
import { chmodSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { git, jobDirectory, ownEnv } from '@benfeather-skills/engine-runtime'
import { afterAll, expect, it } from 'vitest'
import { z } from 'zod'

import { builtInStepNames, defineVerifyStep } from '../../src/verify/verify-steps.ts'
import { cliPath, defined, fixture } from '../support/fixtures.ts'
import { inProcess } from '../support/in-process.ts'
import { passCheckout } from '../support/pass-fixture.ts'

// A step's result as verify reports it.
const stepResult = z.looseObject({ step: z.string(), ok: z.boolean(), seconds: z.number() })

// The step passes while its checked file says so, as a project's unit tests pass or fail.
// Written as oxfmt's defaults lay it out, since the gate's format step checks it.
const extension = `import { defineVerifyStep, run } from "godot-cli";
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
 * @returns A committed checkout whose profile loads the extension, with a passing checked file.
 */
function project() {
  const { f, env } = passCheckout(fixture)
  f.write('.gitignore', '.tmp/\nnode_modules/\n')
  f.write('extension.ts', extension)
  f.write('checks/.gdignore', '')
  f.write('checks/unit/case.py', '# passes\n')
  f.write(
    'godot-cli.json',
    '{ "version": 1, "devShell": "none", "extensions": ["extension.ts"] }\n',
  )
  git(f.ws.root, ['add', '.'])
  git(f.ws.root, ['-c', 'core.hooksPath=/dev/null', 'commit', '-qm', 'Extension'])
  const verify = async (input: object) => {
    const result = await inProcess(f.ws.root, 'verify', { noGodot: true, ...input }, env)
    const data = z
      .looseObject({ steps: z.array(stepResult).optional(), reused: z.unknown().optional() })
      .nullable()
      .parse(result.data)
    const details = z
      .looseObject({ steps: z.array(stepResult).optional() })
      .nullish()
      .parse(result.error?.details)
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
  f.write('README.md', '# Edited\n')
  git(f.ws.root, ['add', 'README.md'])
  const unmatched = await verify({ staged: true })
  expect(unmatched.result).toMatchObject({ ok: true, error: null })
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

it('staged verify loads the staged extension even when the working version cannot be imported', async () => {
  const { f: repo, env } = passCheckout(fixture)
  try {
    repo.write(
      'godot-cli.json',
      JSON.stringify({
        version: 1,
        devShell: 'none',
        extensions: ['extension.ts'],
      }),
    )
    repo.write(
      'extension.ts',
      `import { defineVerifyStep, run } from "godot-cli";
defineVerifyStep({
  name: "staged-only",
  when: ["README.md"],
  run: (ctx) =>
    run(["sh", "-c", "pwd; echo staged extension ran; exit 1"], {
      cwd: ctx.ws.root,
      env: ctx.env,
      log: ctx.job.log("staged-only"),
    }),
});
`,
    )
    git(repo.ws.root, ['add', '.'])
    git(repo.ws.root, ['commit', '-qm', 'Configure extension'])
    repo.write('extension.ts', 'throw new Error("unstaged extension loaded");\n')
    repo.write('README.md', '# Changed\n')
    git(repo.ws.root, ['add', 'README.md'])
    const result = await inProcess(
      repo.ws.root,
      'verify',
      { staged: true, fresh: true, noGodot: true },
      env,
    )
    expect(result.error).toMatchObject({
      code: 'VERIFY_FAILED',
    })
    expect(result.error?.message).toContain('staged extension ran')
    const log = join(jobDirectory(repo.ws, defined(result.jobId)), 'logs/staged-only.log')
    expect(readFileSync(log, 'utf8')).toBe(`${repo.ws.root}\nstaged extension ran\n`)

    // Bun's native module loader has a different async context from Vitest's.
    const cli = Bun.spawnSync(['bun', cliPath, 'verify', '--staged', '--no-godot', '--fresh'], {
      cwd: repo.ws.root,
      env,
      stdout: 'pipe',
      stderr: 'pipe',
    })
    expect(cli.exitCode).toBe(1)
    expect(cli.stderr.toString()).toContain('staged extension ran')
  } finally {
    repo.close()
  }
})

it('staged verify enters the dev shell selected by the staged profile and flake', async () => {
  const repo = fixture({
    'shell/flake.nix': '# staged flake\n',
    'extension.ts': `import { defineVerifyStep } from "godot-cli";
defineVerifyStep({
  name: "dev-shell-fixture",
  when: ["README.md"],
  run: (ctx) => {
    if (ctx.env.STAGED_TEST_SHELL !== "yes") throw new Error("staged shell missing");
  },
});
`,
    'godot-cli.json': JSON.stringify({
      version: 1,
      devShell: 'nix',
      devShellFlake: 'shell',
      extensions: ['extension.ts'],
    }),
  })
  try {
    repo.write('godot-cli.json', JSON.stringify({ version: 1, devShell: 'invalid' }))
    repo.write('shell/flake.nix', '# unstaged flake\n')
    repo.write('README.md', '# Changed\n')
    git(repo.ws.root, ['add', 'README.md'])
    repo.write(
      '.tmp/bin/nix',
      '#!/bin/sh\n[ "$2" = "path:$PWD/shell" ] && grep -qx "# staged flake" shell/flake.nix || exit 1\nexport STAGED_TEST_SHELL=yes\nenv -0\n',
    )
    chmodSync(join(repo.ws.root, '.tmp/bin/nix'), 0o755)
    const env = {
      ...ownEnv(),
      PATH: `${join(repo.ws.root, '.tmp/bin')}:${String(ownEnv()['PATH'])}`,
      GODOT_CLI_NO_NIX: undefined,
      GODOT_CLI_SHELL: undefined,
    }
    const result = await inProcess(
      repo.ws.root,
      'verify',
      { staged: true, fresh: true, noGodot: true },
      env,
    )
    expect(result).toMatchObject({ ok: true, error: null })
    const data = z.looseObject({ steps: z.array(stepResult) }).parse(result.data)
    expect(data.steps.find(({ step }) => step === 'dev-shell-fixture')?.ok).toBe(true)
  } finally {
    repo.close()
  }
})
