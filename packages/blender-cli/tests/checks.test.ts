// The checks' command lines: parsed, refused and documented before Blender starts.
import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import { describe, expect, it } from 'vitest'

import { check, checkNames } from '../src/checks.ts'
import { parseCheck, requireFiles } from '../src/checks/arguments.ts'
import { scratch } from './fake.ts'

const sheet = (...words: readonly string[]) =>
  parseCheck('sheet', check('sheet').takes, ['m.glb', 'o.png', ...words])

describe("a check's arguments", () => {
  it.each(checkNames())('%s declares every argument its script reads', (name) => {
    const { script, takes } = check(name)
    const words = takes.positionals.map((positional) => positional.name)
    const declared = Object.keys(parseCheck(name, takes, words))
    const main = readFileSync(script, 'utf8').split('\ndef main(')[1] ?? ''
    const read = [...main.matchAll(/\bargs\.(\w+)/gu)].map((match) => match[1])
    expect(new Set(read)).toEqual(new Set(declared))
  })

  it('an option takes one word, every word up to the next option, or none', () => {
    expect(
      sheet(
        '--views',
        'front',
        'left',
        '--size=800',
        '--focus-only',
        '--focus',
        'top-left',
        '-.2,0,.5',
      ),
    ).toMatchObject({
      file: 'm.glb',
      out: 'o.png',
      views: ['front', 'left'],
      size: 800,
      focus_only: true,
      focus: ['top-left', '-.2,0,.5'],
      reference: null,
    })
    expect(parseCheck('sheet', check('sheet').takes, ['--', 'm.glb', 'o.png'])).toEqual(sheet())
  })

  it.each([
    [['--view', 'front'], /no option --view/u],
    [['--size'], /--size needs PX/u],
    [['--size', 'wide'], /--size takes a whole number, not "wide"/u],
    [['--size', '1.5'], /whole number/u],
    [['--modes', 'clay', 'wire'], /--modes takes one of .*, not "wire"/u],
    [['more.png'], /no argument "more\.png"/u],
    [['--focus', 'top-frnt'], /--focus takes .*, not "top-frnt"/u],
    [['--focus', '1,2'], /--focus takes/u],
    [['--focus-only'], /--focus-only needs --focus/u],
  ])('sheet refuses %j, saying why', (words, why) => {
    expect(() => sheet(...words)).toThrow(why)
  })

  it('a number is refused unless it is one', () => {
    const height = (word: string) =>
      parseCheck('export-check', check('export-check').takes, ['a.glb', '--height', word])
    expect(height('-0.9')).toMatchObject({ height: -0.9 })
    expect(() => height('tall')).toThrow(/--height takes a number/u)
    expect(() => height('')).toThrow(/--height takes a number/u)
  })

  it('a missing argument is refused by its name', () => {
    expect(() => parseCheck('sheet', check('sheet').takes, ['m.glb'])).toThrow(/needs OUT/u)
  })

  it('a file it reads must exist in the caller’s folder', () => {
    const { takes } = check('sheet')
    const cwd = scratch()
    const values = sheet('--reference', 'concept.png')
    expect(() => {
      requireFiles(takes, values, cwd)
    }).toThrow(/No such file: .*m\.glb/u)
    writeFileSync(join(cwd, 'm.glb'), '')
    expect(() => {
      requireFiles(takes, values, cwd)
    }).toThrow(/No such file: .*concept\.png/u)
    writeFileSync(join(cwd, 'concept.png'), '')
    expect(() => {
      requireFiles(takes, values, cwd)
    }).not.toThrow()
  })
})

it("a check's script run any other way names the commands to use", () => {
  const run = Bun.spawnSync(['python3', check('selftest').script], {
    stdout: 'pipe',
    stderr: 'pipe',
  })
  const stderr = run.stderr.toString()
  expect(run.exitCode).toBe(1)
  expect(stderr).toContain('blender-cli selftest')
  expect(stderr).toContain('blender-cli run')
})
