import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { buildSandbox, settleFiles } from '../src/build-sandbox.ts'
import { spawnExec } from '../src/exec.ts'
import { HARNESSES } from '../src/harnesses/all.ts'
import { loadCondition } from '../src/load-condition.ts'
import { makeRepo } from './git-repo.ts'
import { CONDITIONS } from './harness-fixtures.ts'

/** How long a real CLI's start may take. */
const REAL_CLI_TIMEOUT_MS = 60 * 1000

/** A skill folder in a place each harness loads a repo's skills from. */
const CASES = [
  { harness: 'claude', dir: '.claude/skills' },
  { harness: 'codex', dir: '.agents/skills' },
  { harness: 'codex', dir: '.codex/skills' },
]

let root = ''

beforeAll(async () => {
  root = await mkdtemp(join(tmpdir(), 'evals-repo-skills-listing-'))
})

afterAll(async () => {
  await rm(root, { recursive: true, force: true })
})

describe.each(CASES.filter(({ harness }) => Bun.which(harness) !== null))(
  'the installed $harness’s skills listing in a repo shipping $dir',
  ({ harness: name, dir }) => {
    it(
      'names the repo’s skill beside the condition’s, before any agent starts',
      async () => {
        const harness = HARNESSES.get(name)!
        const condition = await loadCondition(join(CONDITIONS, 'greeting-style'))
        const parentEnv = { PATH: Bun.env['PATH'], TMPDIR: Bun.env['TMPDIR'] }
        const credential = { [harness.credentialVars[0] ?? '']: 'unused' }
        const work = join(root, name, dir)
        const files = await settleFiles(
          harness,
          condition.skills,
          { ...parentEnv, ...credential },
          spawnExec,
        )
        const sandbox = await buildSandbox({
          files,
          condition,
          harness,
          dir: join(work, 'home'),
          parentEnv: { ...parentEnv, ...credential },
          shell: { bin: undefined, vars: {} },
        })
        const cwd = join(work, 'repo')
        const skill = '---\nname: repo-only\ndescription: A repo skill.\n---\n'
        await makeRepo(cwd, { [`${dir}/repo-only/SKILL.md`]: skill })
        const env = Object.fromEntries(
          Object.entries(sandbox.env).filter(([key]) => !harness.credentialVars.includes(key)),
        )
        const listing = harness.skillsListing!
        const result = await spawnExec(listing.command, {
          cwd,
          env,
          timeoutMs: REAL_CLI_TIMEOUT_MS,
        })
        expect(listing.parse(result).toSorted()).toEqual(['repo-only', ...condition.skills])
      },
      REAL_CLI_TIMEOUT_MS,
    )
  },
)
