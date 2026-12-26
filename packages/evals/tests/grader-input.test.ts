import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import { graderInput } from '../src/grader-input.ts'
import type { RanCommand, RunAccount } from '../src/run-account.ts'

const TASK = {
  prompt: 'Make greet.sh greet by name.',
  rubric: 'Prefer the correct change.',
  commit: '3c9d1f70a5b2486e8d0f6b7a91c25e44d83f0a6b',
}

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

/**
 * What the grader is shown of the first run's reply.
 *
 * @param input - The grader's input.
 * @returns The reply.
 */
function replyOf(input: string): string | undefined {
  return /<reply-a>\n(?<shown>.*?)\n<\/reply-a>/su.exec(input)?.groups?.['shown']
}

/**
 * What the grader is shown of the first run's commands.
 *
 * @param input - The grader's input.
 * @returns The command list.
 */
function commandsOf(input: string): string | undefined {
  return /<commands-a>\n(?<shown>.*?)\n<\/commands-a>/su.exec(input)?.groups?.['shown']
}

describe('graderInput without the runs’ accounts', () => {
  it('is what recorded judgements were digested from, byte for byte, where no commit id is shown', () => {
    const digest = createHash('sha256').update(
      graderInput(TASK, [{ diff: PLAIN }, { diff: logOf('/tmp/evals-run-zY9x8W/repo') }], LABELS),
    )
    expect(digest.digest('hex')).toBe(
      '14b9a3d3186ba4a653c5f5cd54348791c02482f05474badc5f0c8b6a20b00219',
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

  it('leaves out a command that touches a skill, however it is written, and does not say so', () => {
    const labels = ['benfeather-skills:to-spec', 'ours:verify', 'acme-tools:pr', 'claude']
    const input = inputWith(
      {
        commands: succeeded(
          'cd /tmp/evals-run-Ab12Cd/home; cat benfeather-skills:{to-spec,verify,setup}/SKILL.md benfeather-skills:start/references/x.md',
          'for s in setup verify; do echo "=== $s"; cat benfeather-skills:$s/SKILL.md; ls -R benfeather-skills:$s; done',
          'cd ~/.claude/skills; ls',
          'tail "$HOME/.codex/log.md" .agents/log.md',
          'ls acme-tools:$s',
          'ls ours:$s',
          'grep -rn To-Spec .',
          'cat docs/skills/verify/notes.md',
          'claude --version',
          'git show 941593d',
          'sh check.sh',
        ),
      },
      labels,
    )
    expect(commandsOf(input)).toBe('[exit 0] sh check.sh')
  })

  it('counts only the commands left out for room, not those that touch a skill', () => {
    const room = Array.from({ length: 2000 }, (_, step) => `run step-${step}.`)
    const without = commandsOf(inputWith({ commands: succeeded(...room) }))
    const skills = succeeded('cat ~/.claude/skills/x/SKILL.md', ...room)
    expect(commandsOf(inputWith({ commands: skills }))).toBe(without)
  })

  it('keeps a check run in the run’s temporary folder, which reads the same for every run', () => {
    const shown = ['/private/var/x9/T/evals-run-Ab12Cd', '/tmp/evals-run-zY9x8W'].map((folder) =>
      commandsOf(inputWith({ commands: succeeded(`cd ${folder}/repo && bun test`) })),
    )
    expect(shown[0]).toContain('/repo && bun test')
    expect(shown[0]).not.toMatch(/evals-run|[<>]/u)
    expect(shown[1]).toBe(shown[0])
  })

  it('cuts each sentence of a reply that shows the run had a skill, and what refers back to it', () => {
    const labels = ['ours:to-spec', 'ours:setup', 'claude']
    const cut = [
      'I skipped the `setup` skill. It needs your choice of `CLAUDE.md` or `AGENTS.md`.',
      'Your workflow asks for a review. I skipped it because I am alone.',
      'This repo has no `docs/agents/`.',
      'Written with to-spec.',
      'I ran `/setup` first.',
      'The notes are in `~/.claude/notes.md`.',
      'I followed ours:setup throughout.',
    ]
    for (const sentences of cut) {
      const reply = `All 14 tests pass. ${sentences} Nothing is committed.`
      expect(replyOf(inputWith({ reply }, labels))).toBe('All 14 tests pass. Nothing is committed.')
    }
  })

  it('drops a line of a reply when nothing of it is left, with its bullet and its label', () => {
    const reply =
      'Done.\n\n- **Tests:** pass.\n- **Setup:** your `start` skill asks for it. It can wait.\n\nBye.'
    expect(replyOf(inputWith({ reply }))).toBe('Done.\n\n- **Tests:** pass.\n\nBye.')
  })

  it('shows no reply when every sentence is cut', () => {
    expect(replyOf(inputWith({ reply: 'I used the spec skill.' }))).toBe('(none)')
  })

  it('keeps a skill’s name where it is an ordinary word', () => {
    const reply = 'Run it to verify the fix. A skilful setup, e.g. `verify()`.'
    const input = inputWith({ reply, commands: succeeded('make verify') }, ['ours:verify'])
    expect(replyOf(input)).toBe(reply)
    expect(commandsOf(input)).toBe('[exit 0] make verify')
  })

  it('changes nothing in a reply when no run has a label', () => {
    const reply = 'I verified it:\n\n1. The tests pass. They ran twice.\n2. It builds.'
    expect(replyOf(inputWith({ reply }, []))).toBe(reply)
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
