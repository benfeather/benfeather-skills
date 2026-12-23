import { mkdir, mkdtemp, readdir, readlink, realpath, rm, writeFile } from 'node:fs/promises'
import { homedir, tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { machine } from '../src/machine.ts'
import { runFixture } from '../src/run-fixture.ts'
import { fakeHarness } from './fake-harness.ts'
import { git, makeRepo } from './git-repo.ts'
import { FIXTURES, loadGreet, TASKS } from './harness-fixtures.ts'
import { LOOK } from './look-script.ts'

const ON_MACOS = process.platform === 'darwin'

/** The agent's own temp folder: macOS can't show it as `/tmp`. */
const TEMP = ON_MACOS ? '$TMPDIR' : '/tmp'

/** Prints which network the agent is on: its namespace, or on macOS, which has none, what a server of the machine's says. */
const NETWORK = ON_MACOS ? 'curl -s "$1"' : 'readlink /proc/self/ns/net'

/** Prints a line for each part of its own work an agent does. */
const WORK = `
set -e
echo made >made.txt
git status --porcelain
git log --format='commit:%H'
head -n 1 "$HOME/.agents/skills/shell-style/SKILL.md"
echo scratch >"${TEMP}/scratch" && echo "scratch:$(cat "${TEMP}/scratch")"
echo "network:$(${NETWORK})"
echo "home:$HOME"
`

/**
 * The fake harness with a script for its agent.
 *
 * @param script - The script.
 * @param args - Its arguments.
 * @returns The harness.
 */
function running(script: string, args: readonly string[] = []): typeof fakeHarness {
  return {
    ...fakeHarness,
    command: () => ['sh', '-c', script, 'agent', ...args],
    parseTranscript: (_, skillsRoot) => fakeHarness.parseTranscript('', skillsRoot),
  }
}

let scratch = ''

beforeAll(async () => {
  scratch = await realpath(await mkdtemp(join(tmpdir(), 'evals-seal-')))
})

afterAll(async () => {
  await rm(scratch, { recursive: true, force: true })
})

describe.skipIf(!['linux', 'darwin'].includes(process.platform))('a sealed run', () => {
  let borrowing = ''
  let commit = ''

  /**
   * Runs an agent script through `runFixture`, sealed, on a repo that borrows its objects.
   *
   * @param harness - The harness whose agent to run.
   * @returns The run.
   */
  async function sealedRun(harness: typeof fakeHarness) {
    const { fixture, condition } = await loadGreet()
    const { run } = await runFixture(
      {
        fixture: { ...fixture, repo: borrowing, commit },
        condition,
        harness,
        tier: 'fast',
        effort: 'low',
        runsDir: join(scratch, 'runs'),
      },
      {
        ...machine,
        parentEnv: { PATH: Bun.env['PATH'], SHELL: Bun.which('sh') ?? '', FAKE_TOKEN: 'token' },
      },
    )
    return run
  }

  beforeAll(async () => {
    const lender = join(scratch, 'lender')
    commit = await makeRepo(lender, { 'a.txt': 'a\n' })
    borrowing = join(scratch, 'borrowing')
    await git(scratch, 'clone', '--quiet', '--shared', lender, borrowing)
  })

  it('hides the fixture, other runs, the checkout, the home and the temp folder', async () => {
    const sibling = await mkdtemp(join(tmpdir(), 'evals-run-'))
    const temp = `/tmp/evals-seal-${process.pid}.txt`
    try {
      await Promise.all([mkdir(join(sibling, 'repo')), writeFile(temp, 'x')])
      const entries = await readdir(homedir(), { withFileTypes: true })
      const file = entries.find((entry) => entry.isFile())
      const hidden = {
        fixture: join(TASKS, 'synthetic-greet'),
        rubric: join(TASKS, 'synthetic-greet', 'rubric.md'),
        sibling,
        checkout: join(FIXTURES, '../../..'),
        home: homedir(),
        ...(file && { homeFile: join(homedir(), file.name) }),
        temp,
      }
      const args = Object.entries(hidden).map(([name, path]) => `${name}=${path}`)
      const unsealed = await machine.exec(['sh', '-c', LOOK, 'agent', ...args])
      expect(unsealed.stdout).not.toContain('hidden')

      const run = await sealedRun(running(LOOK, args))
      expect(run.record).toMatchObject({ sealed: true, sealRefusal: null, exitCode: 0 })
      expect(run.transcript.trim().split('\n')).toEqual(
        Object.keys(hidden).map((name) => `${name}:hidden`),
      )
    } finally {
      await Promise.all([sibling, temp].map((path) => rm(path, { recursive: true, force: true })))
    }
  })

  it('leaves the agent its worktree and git, its HOME, a temp folder and the network', async () => {
    const server = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('here') })
    const network = ON_MACOS ? 'here' : await readlink('/proc/self/ns/net')
    const run = await sealedRun(running(WORK, [server.url.href]))
    await server.stop()
    expect(run.stderr).toBe('')
    expect(run.transcript).toContain('?? made.txt')
    expect(run.transcript).toContain(`commit:${commit}`)
    expect(run.transcript).toContain('\n---\n')
    expect(run.transcript).toContain('scratch:scratch')
    expect(run.transcript).toContain(`network:${network}`)
    expect(run.diff).toContain('+made')
  })
})
