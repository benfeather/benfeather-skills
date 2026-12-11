// GUT's JUnit report read into each test file's verdict, where the report or the run falls short.
import { expect, it } from 'vitest'

import { fileVerdict, parseJunit } from '../../src/game-tests/junit.ts'

const file = 'tests/a_test.gd'

it('reads a case the report names no name or time for as ? in no time', () => {
  const xml = `<testsuites><testsuite name="${file}" tests="1"><testcase status="pass"></testcase></testsuite></testsuites>`
  expect(parseJunit(xml).get(file)).toEqual([{ name: '?', failure: undefined, seconds: 0 }])
})

it("fails a file without a report by the run's problem, or for the missing report", () => {
  expect(fileVerdict(file, null, '', 'Godot crashed')).toMatchObject({
    ok: false,
    failures: ['a_test: Godot crashed'],
  })
  expect(fileVerdict(file, null, '').failures).toEqual(['a_test: GUT wrote no report'])
})

it('fails a file the report leaves out by the SCRIPT ERROR at its path, else points at the log', () => {
  const error = 'SCRIPT ERROR: Parse Error: broken'
  const loaded = `${error}\n   at: GDScript::reload (res://${file}:5)\n`
  const elsewhere = `${error}\n   at: GDScript::reload (res://tests/b_test.gd:5)\n${error}`
  const verdict = (text: string) => fileVerdict(file, new Map(), text).failures
  expect(verdict(loaded)).toEqual([`a_test: GUT ran none of its tests: ${error}`])
  expect(verdict(elsewhere)).toEqual(['a_test: GUT ran none of its tests; see the log'])
})
