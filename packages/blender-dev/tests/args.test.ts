import { describe, expect, it } from 'vitest'

import { parseArguments } from '../src/args.ts'

describe('the command line', () => {
  it("run's own options sit before --, the script's after it", () => {
    expect(
      parseArguments([
        '--json',
        'run',
        '--gpu',
        '--blend',
        'a.blend',
        'bake.py',
        '--',
        '--size',
        '2',
      ]),
    ).toEqual({
      json: true,
      timeoutS: undefined,
      command: {
        kind: 'run',
        script: 'bake.py',
        args: ['--size', '2'],
        gpu: true,
        blend: 'a.blend',
      },
    })
  })

  it("a check's arguments all go to its script", () => {
    expect(parseArguments(['--timeout', '30', 'audit', 'model.glb', '--json'])).toEqual({
      json: false,
      timeoutS: 30,
      command: { kind: 'check', name: 'audit', args: ['model.glb', '--json'] },
    })
  })

  it('jobs: start takes a command, wait an ID and a timeout', () => {
    expect(parseArguments(['job', 'start', 'sheet', 'm.glb']).command).toEqual({
      kind: 'job start',
      argv: ['sheet', 'm.glb'],
    })
    expect(parseArguments(['job', 'wait', 'J', '--timeout', '5']).command).toEqual({
      kind: 'job wait',
      id: 'J',
      timeoutS: 5,
    })
    expect(parseArguments(['job', 'status']).command).toEqual({ kind: 'job status' })
  })

  it('job wait without --timeout waits minutes, yet ends inside a 10-minute shell call', () => {
    const { command } = parseArguments(['job', 'wait', 'J'])
    expect(command).toMatchObject({ kind: 'job wait', id: 'J' })
    const { timeoutS } = command as { timeoutS: number }
    expect(timeoutS).toBeGreaterThan(5 * 60)
    expect(timeoutS).toBeLessThan(10 * 60)
  })

  it('an unknown command or option fails INVALID_ARGUMENT', () => {
    expect(() => parseArguments(['bake'])).toThrow(/no command bake/u)
    expect(() => parseArguments(['run', '--size', '2', 'x.py'])).toThrow(/no option --size/u)
    expect(() => parseArguments(['run'])).toThrow(/needs a script/u)
    expect(() => parseArguments(['--timeout', 'soon', 'doctor'])).toThrow(/number of seconds/u)
  })
})

describe("gui's command line", () => {
  it("gui, gui stop, gui selftest and doctor take --port, defaulting to the add-on's 9876", () => {
    const command = (argv: readonly string[]) => parseArguments(argv).command
    expect(command(['gui'])).toEqual({ kind: 'gui', port: 9876, desktop: false })
    expect(command(['gui', '--port', '9877', 'a.blend'])).toEqual({
      kind: 'gui',
      port: 9877,
      desktop: false,
      file: 'a.blend',
    })
    expect(command(['gui', '--desktop', 'a.blend'])).toEqual({
      kind: 'gui',
      port: 9876,
      desktop: true,
      file: 'a.blend',
    })
    expect(command(['gui', 'stop', '--port', '9877'])).toEqual({ kind: 'gui stop', port: 9877 })
    expect(command(['gui', 'stop'])).toEqual({ kind: 'gui stop', port: 9876 })
    expect(command(['gui', 'selftest'])).toEqual({ kind: 'gui selftest' })
    expect(command(['doctor', '--port', '9877'])).toEqual({ kind: 'doctor', port: 9877 })
    expect(() => command(['gui', '--port', 'x'])).toThrow(/port number/u)
    expect(() => command(['gui', 'a.blend', 'b.blend'])).toThrow(/one file/u)
    expect(() => command(['gui', 'stop', 'a.blend'])).toThrow(/only --port/u)
    expect(() => command(['gui', 'stop', '--desktop'])).toThrow(/only --port/u)
  })
})
