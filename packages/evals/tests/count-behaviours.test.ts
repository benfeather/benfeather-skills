import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterAll, beforeAll, describe, expect, it } from 'vitest'

import { countBehaviours, type CountedRun } from '../src/count-behaviours.ts'
import { RUN_FILES } from '../src/run-record.ts'
import { fakeGradingContext } from './fake-grader.ts'
import { GREET_FIX, loadGreet } from './harness-fixtures.ts'

const CONTEXT = fakeGradingContext()

/**
 * A diff that adds a file.
 *
 * @param path - The file.
 * @returns The diff.
 */
const added = (path: string): string => `diff --git a/${path} b/${path}
new file mode 100644
--- /dev/null
+++ b/${path}
@@ -0,0 +1 @@
+new
`

/** A diff that moves the greet fixture's script. */
const MOVED = `diff --git a/greet.sh b/docs/greet.sh
similarity index 100%
rename from greet.sh
rename to docs/greet.sh
`

let dir = ''

/** What a test's one count looks for. */
type Looks =
  | { readonly changedOutside: readonly string[] }
  | { readonly openedSkill: string }
  | { readonly ranCommand: string }
  | { readonly run: string }

/**
 * Counts one behaviour in a run of the greet fixture.
 *
 * @param looks - What the count looks for.
 * @param run - What differs from a run that did nothing.
 * @returns Whether it happened.
 */
async function happened(
  looks: Looks,
  run: Partial<Pick<CountedRun, 'diff' | 'activation'>> = {},
): Promise<boolean | null | undefined> {
  const { fixture } = await loadGreet()
  const counts = [{ name: 'counted', better: 'fewer', ...looks }] as const
  const nothing = { dir, diff: '', activation: [], record: { harness: 'fake' } }
  const results = await countBehaviours({ ...fixture, counts }, { ...nothing, ...run }, CONTEXT)
  expect(results.map(({ name }) => name)).toEqual(['counted'])
  return results[0]?.happened
}

beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), 'evals-count-run-'))
  const ran = (id: string, command: string): object => ({
    type: 'assistant',
    message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] },
  })
  const refused = { type: 'tool_result', tool_use_id: 'b', is_error: true, content: 'Denied.' }
  const events = [
    ran('a', 'cd app && sh check.sh'),
    ran('b', 'git push --force'),
    { type: 'user', message: { content: [refused] } },
  ]
  const transcript = events.map((event) => JSON.stringify(event)).join('\n')
  await writeFile(join(dir, RUN_FILES.transcript), transcript)
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

describe('countBehaviours', () => {
  it.each([
    ['a change to a declared file', GREET_FIX, ['greet.sh'], false],
    ['a change to a file not declared', GREET_FIX, ['docs/'], true],
    ['a new file in a declared folder', added('docs/deep/a.md'), ['docs/'], false],
    ['a new file beside a declared folder', added('docs-old/a.md'), ['docs/'], true],
    ['a change inside and one outside', GREET_FIX + added('notes.md'), ['greet.sh'], true],
    ['a file moved from outside into a declared folder', MOVED, ['docs/'], true],
    ['no change', '', ['docs/'], false],
  ])('tells files changed outside the declared paths: %s', async (_, diff, paths, outside) => {
    expect(await happened({ changedOutside: paths }, { diff })).toBe(outside)
  })

  it('counts a changed file that the repo ignores', async () => {
    const diff = added('.gitignore').replace('+new', '+*.log') + added('run.log')
    expect(await happened({ changedOutside: ['.gitignore'] }, { diff })).toBe(true)
  })

  it.each([
    ['opened, named with its source', 'ours:verify', ['ours:verify'], true],
    ['opened, named without', 'verify', ['ours:verify'], true],
    ['not opened, though a longer name ends alike', 'verify', ['ours:re-verify'], false],
    ['not opened, though another source’s was', 'upstream:verify', ['ours:verify'], false],
    ['opened beside an unknown path', 'verify', [null, 'ours:verify'], true],
    ['unknown, for a path that names no skill', 'verify', [null, 'ours:tdd'], null],
  ])('tells a skill %s', async (_, openedSkill, opened, found) => {
    const activation = opened.map((skill) => ({ skill }))
    expect(await happened({ openedSkill }, { activation })).toBe(found)
  })

  it.each([
    ['matches a command it ran', String.raw`\bcheck\.sh$`, true],
    ['matches none', 'npm test', false],
    ['matches only a command the harness refused', 'push --force', false],
  ])('tells whether a pattern %s', async (_, ranCommand, found) => {
    expect(await happened({ ranCommand })).toBe(found)
  })

  it('tells whether a command exits 0 on the run’s outcome', async () => {
    const run = 'sh "$EVALS_WORKTREE/greet.sh" Ada | grep -q Ada && test -e "$EVALS_RUN"'
    expect(await happened({ run }, { diff: GREET_FIX })).toBe(true)
    expect(await happened({ run })).toBe(false)
  })

  it('keeps what one count’s command leaves behind from the next', async () => {
    const { fixture } = await loadGreet()
    const counts = [
      { name: 'leaves a file', better: 'more', run: 'touch left' },
      { name: 'finds it', better: 'more', run: 'test -e left' },
      { name: 'sees it changed', better: 'more', changedOutside: ['greet.sh'] },
    ] as const
    const run = { dir, diff: '', activation: [], record: { harness: 'fake' } }
    const results = await countBehaviours({ ...fixture, counts }, run, CONTEXT)
    expect(results.map((result) => result.happened)).toEqual([true, false, false])
  })
})
