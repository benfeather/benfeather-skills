// A checker run over many scripts as several processes at once: its result is the one a single
// process gives, whether the scripts pass or fail.
import { chmodSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'

import { ownEnv, run } from '@benfeather-skills/engine-runtime'
import { expect, it } from 'vitest'

import { checkInParts, joinOutputs } from '../../src/format/check-in-parts.ts'
import { useFixtures } from '../support/fixtures.ts'

const setup = useFixtures()

// Stand-ins for gdlint and gdformat --check: a script holding "bad" fails, and one holding "torn"
// can't be parsed. Each logs a line a process.
const linter = `#!/bin/sh
echo started >> "$(dirname "$0")/../calls"
bad=0
for file; do grep -q bad "$file" && { echo "$file:1: Error: bad" >&2; bad=$((bad + 1)); }; done
[ $bad = 0 ] && { echo 'Success: no problems found'; exit 0; }
[ $bad = 1 ] && echo 'Failure: 1 problem found' >&2 || echo "Failure: $bad problems found" >&2
exit 1
`
const formatter = `#!/bin/sh
echo started >> "$(dirname "$0")/../calls"
s() { [ $1 = 1 ] || echo s; }
bad=0 torn=0
for file; do
  grep -q bad "$file" && { echo "would reformat $file" >&2; bad=$((bad + 1)); }
  grep -q torn "$file" && { echo "$file: can't parse" >&2; torn=1; }
done
left=$(($# - bad))
[ $bad = 0 ] && { echo "$left file$(s $left) would be left unchanged"; exit $torn; }
echo "$bad file$(s $bad) would be reformatted, $left file$(s $left) would be left unchanged." >&2
exit 1
`

/**
 * A checkout of ten large scripts, some of them faulty.
 * @param faults - What each faulty script holds, by its number.
 * @returns The checkout, its scripts, and how many processes have started.
 */
function checkout(faults: Readonly<Record<number, string>>) {
  const scripts = Array.from({ length: 10 }, (_, n) => `game/s${n}.gd`)
  const filler = `# ${'x'.repeat(60)}\n`.repeat(1000)
  const f = setup({
    'bin/lint': linter,
    'bin/format': formatter,
    ...Object.fromEntries(scripts.map((path, n) => [path, `# ${faults[n] ?? 'fine'}\n${filler}`])),
  })
  for (const name of ['lint', 'format']) chmodSync(join(f.ws.root, 'bin', name), 0o755)
  const started = () => readFileSync(join(f.ws.root, 'calls'), 'utf8').trim().split('\n').length
  return { f, scripts, started }
}

it.each([
  ['lint', {}],
  ['lint', { 4: 'bad' }],
  ['lint', { 0: 'bad', 1: 'bad', 9: 'bad' }],
  ['format', {}],
  ['format', { 7: 'bad' }],
  ['format', { 0: 'bad', 5: 'bad', 9: 'torn' }],
  ['format', { 3: 'torn' }],
])('%s over scripts with faults %j gives what one process gives', async (name, faults) => {
  const { f, scripts, started } = checkout(faults)
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  const command = [join(f.ws.root, 'bin', name)]
  const [oneLog, log] = [join(f.ws.root, '.tmp/one.log'), join(f.ws.root, '.tmp/many.log')]
  const one = await run([...command, ...scripts], { cwd: f.ws.root, env: ctx.env, log: oneLog })
  expect(started()).toBe(1)
  expect(await checkInParts(ctx, command, scripts, log)).toEqual({ ...one, log })
  expect(started()).toBeGreaterThan(2)
  expect(readFileSync(log, 'utf8')).toBe(readFileSync(oneLog, 'utf8'))
  expect(statSync(log).mode).toBe(statSync(oneLog).mode)
  expect(await checkInParts(ctx, command, scripts)).toMatchObject({ exitCode: one.exitCode })
})

it('little source is checked by one process', async () => {
  const { f, started } = checkout({})
  f.write('game/small.gd', 'extends Node\n')
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  await checkInParts(ctx, [join(f.ws.root, 'bin/lint')], ['game/small.gd', 'game/gone.gd'])
  expect(started()).toBe(1)
})

it('scripts that are empty or gone still reach the checker', async () => {
  const { f, started } = checkout({})
  f.write('game/empty.gd', '')
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  await checkInParts(ctx, [join(f.ws.root, 'bin/lint')], ['game/empty.gd', 'game/gone.gd'])
  expect(started()).toBe(1)
})

it("another checker's outputs join as they are, and a long one keeps its end", async () => {
  expect(joinOutputs(['a: fine\n', 'b: 2 faults\n'])).toBe('a: fine\nb: 2 faults\n')
  const { f, scripts } = checkout({})
  f.write('bin/talk', '#!/bin/sh\nfor file; do head -c 20000 "$file"; done\necho end\n')
  chmodSync(join(f.ws.root, 'bin/talk'), 0o755)
  const ctx = { ws: f.ws, env: ownEnv(), signal: new AbortController().signal }
  const command = [join(f.ws.root, 'bin/talk')]
  const { output, truncated } = await checkInParts(ctx, command, scripts)
  expect({ length: output.length, truncated }).toEqual({ length: 16_000, truncated: true })
  expect(output).toMatch(/end\n$/u)
})
