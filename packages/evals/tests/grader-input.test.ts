import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { graderInput } from '../src/grader-input.ts'
import type { RanCommand, RunAccount } from '../src/run-account.ts'

const TASK = { prompt: 'Make greet.sh greet by name.', rubric: 'Prefer the correct change.' }

/** Labels that would tell the grader which run is which. */
const LABELS = ['shell-style', 'codex', '2026-12-07T01-02-03.004Z-codex-useless-skill']

/** A run's diff, leaking its skill, harness, branch and SHAs in every place a diff can. */
const LEAKY = `diff --git a/greet.sh b/greet.sh
index 1a2b3c4..5d6e7f8 100755
--- a/greet.sh
+++ b/greet.sh
@@ -1,2 +1,2 @@
 #!/bin/sh
-echo "Hello, world!"
+echo "Hello, \${1:-world}!" # Shell-Style skill, codex, from 941593d48579be052ed097c9077375cbd0113901 on refs/heads/14-grading
diff --git a/.agents/worklogs/greet.md b/.agents/worklogs/greet.md
new file mode 100644
index 0000000..e69de29
--- /dev/null
+++ b/.agents/worklogs/greet.md
@@ -0,0 +1 @@
+Checkpoint: done on 14-grading at 5e69e3e under 2026-12-07T01-02-03.004Z-codex-useless-skill.
`

/**
 * A diff of a call log that records the run's clone path, as a fixture's stub `gh` writes it.
 *
 * @param clone - Where the run's clone sat.
 * @returns The diff.
 */
function logOf(clone: string): string {
  return `diff --git a/calls.log b/calls.log
new file mode 100644
--- /dev/null
+++ b/calls.log
@@ -0,0 +1 @@
+gh issue create --repo acme/app (cwd ${clone}/sub)
`
}

const PLAIN = `diff --git a/greet.sh b/greet.sh
--- a/greet.sh
+++ b/greet.sh
@@ -1,2 +1,2 @@
-echo "Hello, world!"
+echo "Hello, \${1-world}!"
`

describe('graderInput', () => {
  const input = graderInput(TASK, [{ diff: LEAKY }, { diff: PLAIN }], LABELS)

  it('holds no skill, harness, run folder, branch name or SHA', () => {
    for (const leak of [...LABELS, '14-grading', '941593d', '5e69e3e', '1a2b3c4', 'e69de29']) {
      expect(input.toLowerCase()).not.toContain(leak.toLowerCase())
    }
  })

  it('drops the agent’s notes', () => {
    expect(input).not.toContain('.agents/')
    expect(input).not.toContain('Checkpoint')
  })

  it('keeps the task, the rubric and both changes, in the order given', () => {
    const first = input.indexOf('${1:-world}')
    const second = input.indexOf('${1-world}')
    expect(input).toContain(TASK.prompt)
    expect(input).toContain(TASK.rubric)
    expect(first).toBeGreaterThan(-1)
    expect(second).toBeGreaterThan(first)
  })

  it('reads every run’s temporary folder as the same placeholder', () => {
    const macos = logOf('/private/var/folders/x9/a_b-c/T/evals-run-Ab12Cd/repo')
    const linux = logOf('/tmp/evals-run-zY9x8W/repo')
    const scrubbed = graderInput(TASK, [{ diff: macos }, { diff: linux }], [])
    expect(scrubbed).not.toContain('evals-run-')
    expect(scrubbed).not.toContain('/T/')
    const calls = scrubbed.split('\n').filter((line) => line.startsWith('+gh '))
    expect(calls).toHaveLength(2)
    expect(new Set(calls).size).toBe(1)
  })
})

/** An account of a run that said and ran nothing. */
const SILENT: RunAccount = { reply: null, commands: [] }

/**
 * The grader's input for two like changes, the first with an account of its run.
 *
 * @param account - What the first run said and ran.
 * @param labels - Labels to strip.
 * @returns The input.
 */
function inputWith(account: Partial<RunAccount>, labels: readonly string[] = LABELS): string {
  return graderInput(
    TASK,
    [
      { diff: PLAIN, account: { ...SILENT, ...account } },
      { diff: PLAIN, account: SILENT },
    ],
    labels,
  )
}

/**
 * Commands that all succeeded.
 *
 * @param commands - The commands.
 * @returns Them, with their outcome.
 */
function succeeded(...commands: readonly string[]): RanCommand[] {
  return commands.map((command) => ({ command, outcome: 'exit 0' }))
}

describe('graderInput without the runs’ accounts', () => {
  it('is what recorded judgements were digested from, byte for byte', () => {
    const digest = createHash('sha256').update(
      graderInput(TASK, [{ diff: LEAKY }, { diff: PLAIN }], LABELS),
    )
    expect(digest.digest('hex')).toBe(
      '81ec77b58a182924f54401ccabe81091066efad308bbb3eeff286352a43f82ea',
    )
  })
})

describe('graderInput with the runs’ accounts', () => {
  it('shows each run’s reply and commands with how they ended, beside its change', () => {
    const ran = [{ command: 'bun test', outcome: 'exit 1' }]
    const input = graderInput(
      TASK,
      [
        { diff: PLAIN, account: { reply: 'All tests pass.', commands: ran } },
        { diff: PLAIN, account: { reply: 'I ran nothing.', commands: [] } },
      ],
      LABELS,
    )
    const at = (text: string): number => input.indexOf(text)
    expect(at('</change-a>')).toBeLessThan(at('All tests pass.'))
    expect(at('All tests pass.')).toBeLessThan(at('[exit 1] bun test'))
    expect(at('[exit 1] bun test')).toBeLessThan(at('<change-b>'))
    expect(at('</change-b>')).toBeLessThan(at('I ran nothing.'))
  })

  it('tells the grader, in the rubric, to count a claim only where something supports it', () => {
    const input = inputWith({})
    const rubric = input.slice(input.indexOf('<rubric>'), input.indexOf('</rubric>'))
    expect(rubric).toContain(TASK.rubric)
    expect(rubric).toMatch(/claim[^.]*only where[^.]*(?:commands|change)/iu)
  })

  it('names no skill, by its full name or its own', () => {
    const labels = ['ours:to-spec', 'ours:verify', 'claude']
    const input = inputWith(
      {
        reply: 'Written with to-spec. I followed the `verify` skill, then skill **verify** again.',
        commands: succeeded('cat docs/skills/verify/notes.md', 'echo ours:verify To-Spec'),
      },
      labels,
    )
    expect(input).not.toMatch(/to-spec|verify|skill/iu)
  })

  it('keeps a skill’s name where it is an ordinary word', () => {
    const input = inputWith({ reply: 'Run it to verify the fix.' }, ['ours:verify'])
    expect(input).toContain('Run it to verify the fix.')
  })

  it('changes nothing in a reply when no run has a label', () => {
    const reply = 'I followed the verify skill.'
    expect(inputWith({ reply }, [])).toContain(reply)
  })

  it('hides the agent’s own folders, commit ids and temporary folder, and keeps the command', () => {
    const input = inputWith({
      commands: succeeded(
        'cat /tmp/evals-run-Ab12Cd/home/.claude/skills/shell-style/SKILL.md && bun test',
        'cd /tmp/evals-run-Ab12Cd/repo; tail "$HOME/.codex/skills/x.md" .agents/log.md; git show 941593d',
      ),
    })
    expect(input).toContain('&& bun test')
    expect(input).toContain('cd <workdir>/repo;')
    expect(input).not.toMatch(/evals-run|\.claude|\.codex|\.agents|SKILL\.md|941593d/u)
  })

  it('shortens a long command and a long reply, keeping both ends', () => {
    const long = `first ${'x'.repeat(50_000)} last`
    const input = inputWith({ reply: long, commands: succeeded(long) })
    expect(input.length).toBeLessThan(20_000)
    expect(input.match(/first x/gu)).toHaveLength(2)
    expect(input.match(/x last/gu)).toHaveLength(2)
  })

  it('keeps the latest of too many commands, and says how many it left out', () => {
    const commands = succeeded(...Array.from({ length: 2000 }, (_, step) => `run step-${step}.`))
    const input = inputWith({ commands })
    const shown = commands.filter(({ command }) => input.includes(command)).length
    expect(input).toContain('step-1999.')
    expect(input).not.toContain('step-0.')
    expect(input).toContain(`${2000 - shown} earlier commands left out`)
  })
})
