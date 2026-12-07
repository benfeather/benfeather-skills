import { writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { expect, it } from 'vitest'

import { admissionVariable, liveAdmission } from '../src/admission-record.ts'
import type { Admission, Engine } from '../src/admission-types.ts'
import { admit, admittedCommand, enclosingAdmission } from '../src/index.ts'
import { readJson } from '../src/json-file.ts'
import { caller, headless, pools, rootRun, scratch, type CallRun } from './admission-support.ts'

/**
 * The error `admit` refuses `run` with.
 * @param run - The run.
 * @returns What it failed with.
 */
async function refusedWith(run: CallRun): Promise<unknown> {
  try {
    await admit(scratch(), run, () => Promise.resolve())
  } catch (error) {
    return error
  }
  throw new Error('admitted')
}

it('a run whose engine claims no whole number of bytes, or timed off the GPU, is refused naming it', async () => {
  const none: Engine = { ...headless(), memory: { ...headless().memory, claimBytes: 0 } }
  expect(await refusedWith(rootRun('engine run', [none], caller()))).toMatchObject({
    code: 'INVALID_ARGUMENT',
    details: expect.objectContaining({ refused: expect.stringContaining('claiming 0 bytes') }),
  })
  const timed = { operation: 'frame timing', engines: [], timed: true, inside: caller() }
  expect(await refusedWith(timed)).toMatchObject({
    details: expect.objectContaining({ refused: 'a timed run rendered headless' }),
  })
  expect(await refusedWith({ ...timed, render: 'software' })).toMatchObject({
    details: expect.objectContaining({ refused: 'a timed run rendered software' }),
  })
})

it('a GPU lease with no size set is sized by the card', async () => {
  const root = caller({ env: { ENGINE_RUNTIME_GPU_SLOTS: '' } })
  const run = { operation: 'scene shot', render: 'gpu', engines: [], inside: root } as const
  expect(await admit(scratch(), run, (held) => Promise.resolve(held.granted.render))).toBe('gpu')
})

it('a command has no cap in a turn, nor for an engine with none, and runs wrapped as asked', async () => {
  const ws = scratch()
  const turn = await admit(ws, rootRun('turn', [], caller()), (held) =>
    Promise.resolve(admittedCommand(held, ['godot'])),
  )
  expect(turn.memory).toBeUndefined()
  const uncapped: Engine = {
    ...headless(),
    memory: { ...headless().memory, limitBytes: undefined },
  }
  const wrapped = await admit(ws, rootRun('engine run', [uncapped], caller()), (held) =>
    Promise.resolve(admittedCommand(held, ['godot'], { wrap: (command) => ['env', ...command] })),
  )
  expect(wrapped.memory).toBeUndefined()
  expect(wrapped.command.slice(-2)).toEqual(['env', 'godot'])
})

it('an admission admit never gave runs no command', () => {
  const foreign: Admission = { env: {}, granted: { render: 'headless', timed: false }, waitedMs: 0 }
  expect(() => admittedCommand(foreign, ['godot'])).toThrow(
    expect.objectContaining({ code: 'INVALID_ARGUMENT' }),
  )
})

it("an admission held here encloses what it launches; another token's record, or a dead holder's, is no admission", async () => {
  const ws = scratch()
  await admit(ws, rootRun('engine run', [headless(2)], caller()), (held) => {
    expect(enclosingAdmission(held)).toMatchObject({ engines: true })
    const token = held.env[admissionVariable] ?? ''
    const path = join(pools(), 'admissions', `${token}.json`)
    const record = readJson<object>(path)
    writeFileSync(join(pools(), 'admissions', 'other.json'), JSON.stringify(record))
    expect(liveAdmission(pools(), { [admissionVariable]: 'other' })).toBeUndefined()
    writeFileSync(path, JSON.stringify({ ...record, pid: 2_147_483_647, identity: 'absent' }))
    expect(liveAdmission(pools(), held.env)).toBeUndefined()
    return Promise.resolve()
  })
})
