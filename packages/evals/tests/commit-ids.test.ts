import { describe, expect, it } from 'vitest'

import { graderInput } from '../src/grader-input.ts'

/** Two commits' full ids. */
const ONE = '941593d48579be052ed097c9077375cbd0113901'
const OTHER = '5e69e3eb27c0d1a4f8890b6d3c2e71f5a4b0c9d8'

const TASK = {
  prompt: 'Say which commit broke it.',
  rubric: 'Prefer the right commit.',
  commit: '3c9d1f70a5b2486e8d0f6b7a91c25e44d83f0a6b',
}

/**
 * What the grader is shown where two runs named commits.
 *
 * @param a - The ids the first run's change holds.
 * @param b - The second's.
 * @param task - The task.
 * @returns What each id reads as, by side.
 */
function shown(
  a: readonly string[],
  b: readonly string[],
  task = TASK,
): readonly [string[], string[]] {
  const diff = (ids: readonly string[]): string =>
    `diff --git a/note b/note\n--- a/note\n+++ b/note\n@@ -0,0 +${ids.length} @@\n${ids.map((id) => `+Broken by ${id}.\n`).join('')}`
  const input = graderInput(task, [{ diff: diff(a) }, { diff: diff(b) }], [])
  const named = input
    .split('</change-a>')
    .map((side) => [...side.matchAll(/Broken by (?<id>.*)\./gu)].map((found) => found[1] ?? ''))
  return [named[0] ?? [], named[1] ?? []]
}

describe('a commit id in what the grader is shown', () => {
  it('reads as another id of its length, not as a field left unfilled', () => {
    const [full, short] = shown([ONE, OTHER.slice(0, 7)], [])[0]
    expect(full).toMatch(/^[0-9a-f]{40}$/u)
    expect(short).toMatch(/^[0-9a-f]{7}$/u)
    expect(full).not.toBe(ONE)
    expect(short).not.toBe(OTHER.slice(0, 7))
  })

  it('reads the same on both sides, and unlike any other commit’s', () => {
    const [a, b] = shown([ONE, OTHER], [OTHER, ONE])
    expect(b).toEqual(a.toReversed())
    expect(a[0]).not.toBe(a[1])
  })

  it('still abbreviates the full id it is short for', () => {
    const [a, b] = shown([ONE], [ONE.slice(0, 7), ONE.slice(0, 12)])
    expect(b).toEqual([a[0]?.slice(0, 7), a[0]?.slice(0, 12)])
  })

  it('is never a real id: not one either run named, the task’s own or one its text gives', () => {
    const short = ONE.slice(0, 7)
    const usual = shown([short], [])[0][0] ?? ''
    const rest = 'a1'.repeat(16).slice(0, 33)
    const real = [
      shown([short], [usual]),
      shown([short], [], { ...TASK, commit: usual + rest }),
      shown([short], [], { ...TASK, prompt: `Look at ${usual}.` }),
      shown([short], [], { ...TASK, rubric: `The commit is ${usual}.` }),
    ].map(([a]) => a[0])
    for (const standIn of real) {
      expect(standIn).toMatch(/^[0-9a-f]{7}$/u)
      expect(standIn).not.toBe(usual)
      expect(standIn).not.toBe(short)
    }
  })
})
