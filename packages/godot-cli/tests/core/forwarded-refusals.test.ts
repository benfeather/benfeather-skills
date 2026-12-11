// Every refusal of a command line's words, before or after --, names its fix: an agent reading one
// alone knows the command to give instead.
import { expect, it } from 'vitest'

import { parseArguments } from '../../src/core/command.ts'
import { godotArgs } from '../../src/core/godot-args.ts'
import { operations } from '../../src/core/operations.ts'
import { refuseManagedMode } from '../../src/engine/managed-mode.ts'
import { jobRequest } from '../../src/jobs/start.ts'
import { loadOperations } from '../../src/registry.ts'
import { refuseOwnFlagsAfterDash } from '../../src/scenario/forwarded-flags.ts'
import { defined } from '../support/fixtures.ts'
import { namesFix, refusal } from '../support/refusals.ts'

await loadOperations()

const parsed = (name: string, args: readonly string[]) => () =>
  refusal(() => parseArguments(defined(operations.get(name)), args))
const flags = { seedFlag: '--rng', outFlag: '--out' }
const afterDash = (forward: readonly string[]) => () =>
  refusal(() => {
    refuseOwnFlagsAfterDash({ ...flags, names: ['look'], forward })
  })
const managed = (words: readonly string[]) => () =>
  refusal(() => {
    refuseManagedMode(godotArgs(words))
  })

/** Every refusal, each triggered through its interface. */
const messages: Readonly<Record<string, () => string>> = {
  'parseArguments: a string flag followed by an unknown flag': parsed('image sheet', [
    '--out',
    '--outt',
    'a.png',
  ]),
  'parseArguments: an unknown flag': parsed('scenario affected', ['--nope']),
  'parseArguments: an unknown flag near a known one': parsed('image sheet', ['--output', 'x']),
  'parseArguments: --forward as a flag': parsed('scenario run', ['look', '--forward', '--x']),
  'parseArguments: words after -- of an operation that reads none': parsed('image sheet', [
    'a.png',
    'b.png',
    '--',
    'c.png',
  ]),
  "parseArguments: an operation's flag before job start's --": parsed('job start', [
    'scenario run',
    '--repeat',
    '2',
  ]),
  'parseArguments: an unquoted operation under job start': parsed('job start', [
    'scenario',
    'run',
    'look',
  ]),
  'jobRequest: a pasted command after --': () =>
    refusal(() => jobRequest(undefined, {}, ['godot-cli', 'scenario', 'run', 'look'])),
  'jobRequest: no operation at all': () => refusal(() => jobRequest(undefined, {}, ['look'])),
  'jobRequest: an operation with no durable job': () =>
    refusal(() => jobRequest('job list', {}, [])),
  'refuseOwnFlagsAfterDash: --seed after --': afterDash(['--skip-to', 'night', '--seed', '3']),
  "refuseOwnFlagsAfterDash: the profile's seed flag after --": afterDash(['--rng=3']),
  'refuseOwnFlagsAfterDash: --out after --': afterDash(['--out', '.tmp/shots']),
  'refuseManagedMode: the editor': managed(['-e', '--path', '.']),
  'refuseManagedMode: an import': managed(['--import']),
  'refuseManagedMode: an export': managed(['--export-release', 'Linux', 'out']),
}

it.each(Object.entries(messages))('%s names its fix', (_, message) => {
  const text = message()
  expect(text).not.toBe('')
  expect(text).toMatch(namesFix)
})
