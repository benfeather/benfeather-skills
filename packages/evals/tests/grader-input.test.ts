import { describe, expect, it } from 'vitest'

import { graderInput } from '../src/grader-input.ts'

const TASK = { prompt: 'Make greet.sh greet by name.', rubric: 'Prefer the correct change.' }

/** Labels that would tell the grader which run is which. */
const LABELS = [
  'useless-skill',
  'shell-style',
  'codex',
  '2026-12-07T01-02-03.004Z-codex-useless-skill',
]

/** A run's diff, leaking its condition, skill, branch and SHAs in every place a diff can. */
const LEAKY = `diff --git a/greet.sh b/greet.sh
index 1a2b3c4..5d6e7f8 100755
--- a/greet.sh
+++ b/greet.sh
@@ -1,2 +1,2 @@
 #!/bin/sh
-echo "Hello, world!"
+echo "Hello, \${1:-world}!" # Shell-Style skill, Useless-Skill condition, codex, from 941593d48579be052ed097c9077375cbd0113901 on refs/heads/14-grading
diff --git a/.agents/worklogs/greet.md b/.agents/worklogs/greet.md
new file mode 100644
index 0000000..e69de29
--- /dev/null
+++ b/.agents/worklogs/greet.md
@@ -0,0 +1 @@
+Checkpoint: done on 14-grading at 5e69e3e under 2026-12-07T01-02-03.004Z-codex-useless-skill.
`

const PLAIN = `diff --git a/greet.sh b/greet.sh
--- a/greet.sh
+++ b/greet.sh
@@ -1,2 +1,2 @@
-echo "Hello, world!"
+echo "Hello, \${1-world}!"
`

describe('graderInput', () => {
  const input = graderInput(TASK, [LEAKY, PLAIN], LABELS)

  it('holds no condition label, skill, harness, run folder, branch name or SHA', () => {
    for (const leak of [
      ...LABELS,
      'Useless-Skill',
      '14-grading',
      '941593d',
      '5e69e3e',
      '1a2b3c4',
      'e69de29',
    ]) {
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
})
