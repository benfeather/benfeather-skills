import { assert, describe, expect, it } from 'vitest'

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

  it("a check's arguments are its own, parsed as it declares them", () => {
    const words = ['model.glb', '--json', 'audit.json']
    expect(parseArguments(['--timeout', '30', 'audit', ...words])).toMatchObject({
      json: false,
      timeoutS: 30,
      command: {
        kind: 'check',
        name: 'audit',
        args: words,
        values: { file: 'model.glb', json: 'audit.json' },
      },
    })
  })

  it('jobs: start takes a command, wait an ID and a timeout', () => {
    expect(parseArguments(['job', 'start', 'sheet', 'm.glb', 'o.png']).command).toEqual({
      kind: 'job start',
      argv: ['sheet', 'm.glb', 'o.png'],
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
    assert(command.kind === 'job wait')
    expect(command.id).toBe('J')
    const { timeoutS } = command
    expect(timeoutS).toBeGreaterThan(5 * 60)
    expect(timeoutS).toBeLessThan(10 * 60)
  })

  it('an unknown command or option fails INVALID_ARGUMENT', () => {
    expect(() => parseArguments(['bake'])).toThrow(/no command bake/u)
    expect(() => parseArguments(['run', '--size', '2', 'x.py'])).toThrow(/no option --size/u)
    expect(() => parseArguments(['run'])).toThrow(/needs a script/u)
    expect(() => parseArguments(['run', 'x.py', '--blend'])).toThrow(/--blend needs a file/u)
    expect(() => parseArguments(['--timeout', 'soon', 'doctor'])).toThrow(/number of seconds/u)
  })

  it('job status takes an optional ID, cancel a required one', () => {
    expect(parseArguments(['job', 'status', 'J']).command).toEqual({ kind: 'job status', id: 'J' })
    expect(parseArguments(['job', 'cancel', 'J']).command).toEqual({ kind: 'job cancel', id: 'J' })
  })

  it.each([
    [['job', 'start'], /needs a command/u],
    [['job', 'wait'], /job wait needs a job ID/u],
    [['job'], /job {2}needs a job ID/u],
    [['job', 'pause', 'J'], /takes start, wait, status or cancel/u],
    [['doctor', 'extra'], /doctor takes only --port/u],
  ])('refuses %j', (argv, message) => {
    expect(() => parseArguments(argv)).toThrow(message)
  })
})

describe("gui's command line", () => {
  it("gui, gui stop and doctor take --port, defaulting to the add-on's 9876", () => {
    const command = (argv: readonly string[]) => parseArguments(argv).command
    expect(command(['gui'])).toEqual({ kind: 'gui', port: 9876 })
    expect(command(['gui', '--port', '9877', 'a.blend'])).toEqual({
      kind: 'gui',
      port: 9877,
      file: 'a.blend',
    })
    expect(command(['gui', 'stop', '--port', '9877'])).toEqual({ kind: 'gui stop', port: 9877 })
    expect(command(['gui', 'stop'])).toEqual({ kind: 'gui stop', port: 9876 })
    expect(command(['doctor', '--port', '9877'])).toEqual({ kind: 'doctor', port: 9877 })
    expect(() => command(['gui', '--port', 'x'])).toThrow(/port number/u)
    expect(() => command(['gui', 'a.blend', 'b.blend'])).toThrow(/one file/u)
    expect(() => command(['gui', 'stop', 'a.blend'])).toThrow(/only --port/u)
    expect(() => command(['gui', '--open'])).toThrow(/one file/u)
  })
})
