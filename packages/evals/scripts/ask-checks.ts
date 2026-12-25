#!/usr/bin/env bun
// Asks a fixture's asked checks about a worktree, as a run's are asked, and prints their results
// as JSON. `evals/scripts/self_test.py --ask` runs it on each prepared outcome. It costs money:
// each ask is a live call.
//
//   CLAUDE_CODE_OAUTH_TOKEN=… bun packages/evals/scripts/ask-checks.ts <fixture> <worktree>
import { askCheck } from '../src/asked-check.ts'
import { claude } from '../src/harnesses/claude.ts'
import { inSequence } from '../src/in-sequence.ts'
import { loadFixture } from '../src/load-fixture.ts'
import { machine } from '../src/machine.ts'

const [fixtureDir, cwd] = process.argv.slice(2)
if (fixtureDir === undefined || cwd === undefined) {
  process.stderr.write('usage: ask-checks.ts <fixture> <worktree>\n')
  process.exit(2)
}
const { checks } = await loadFixture(fixtureDir, machine.exec)
const asked = checks.filter((check) => 'ask' in check)
const run = { cwd, harness: claude.name }
const results = await inSequence(asked, (check) => askCheck(check, run, machine))
process.stdout.write(`${JSON.stringify(results)}\n`)
