// A child's hits land on the workers' entry for the same construct, however Bun's sparse map
// placed it, and a construct the workers' map lacks still shows.
import type { FileCoverageData, Range } from '@vitest/istanbul-lib-coverage'
import { describe, expect, it } from 'vitest'

import { projectCoverage } from '../src/project-coverage.ts'

const range = (line: number, column: number, endLine = line): Range => ({
  start: { line, column },
  end: { line: endLine, column: 80 },
})

const file = (parts: Partial<FileCoverageData>): FileCoverageData => ({
  path: '/p/src/a.ts',
  statementMap: {},
  fnMap: {},
  branchMap: {},
  s: {},
  f: {},
  b: {},
  ...parts,
})

describe('statements', () => {
  it("covers the workers' statement a child ran at the same start", () => {
    const reference = file({ statementMap: { 0: range(3, 2) }, s: { 0: 0 } })
    const child = file({ statementMap: { 0: range(3, 2, 5) }, s: { 0: 2 } })
    expect(projectCoverage(reference, child).s).toEqual({ 0: 2 })
  })

  it('takes a start mapped later on the same line as the nearest statement before it', () => {
    const reference = file({
      statementMap: { 0: range(36, 0), 1: range(36, 13) },
      s: { 0: 1, 1: 0 },
    })
    const child = file({ statementMap: { 0: range(36, 24) }, s: { 0: 1 } })
    expect(projectCoverage(reference, child).s).toEqual({ 0: 1, 1: 1 })
  })

  it('keeps a statement the workers never mapped, so its gap still shows', () => {
    const reference = file({ statementMap: { 0: range(3, 2) }, s: { 0: 1 } })
    const child = file({ statementMap: { 0: range(9, 2) }, s: { 0: 0 } })
    const projected = projectCoverage(reference, child)
    expect(Object.keys(projected.statementMap)).toHaveLength(2)
    expect(Object.values(projected.s)).toContain(0)
  })
})

describe('functions', () => {
  it('counts a function by where its body starts, whatever its name or declaration', () => {
    const fn = (name: string, declColumn: number) => ({
      name,
      decl: range(20, declColumn),
      loc: range(20, 16),
      line: 20,
    })
    const reference = file({ fnMap: { 0: fn('(anonymous_1)', 4) }, f: { 0: 0 } })
    const child = file({ fnMap: { 0: fn('(anonymous_3)', 10) }, f: { 0: 1 } })
    expect(projectCoverage(reference, child).f).toEqual({ 0: 1 })
  })
})

describe('branches', () => {
  const branch = (type: string, line: number, arms: Range[]) => ({
    type,
    loc: range(line, 2),
    locations: arms,
    line,
  })

  it("takes a branch whose arms start where the workers' do as that branch, its start aside", () => {
    const reference = file({
      branchMap: { 0: branch('default-arg', 18, [range(18, 55)]) },
      b: { 0: [0] },
    })
    const child = file({
      branchMap: { 0: branch('default-arg', 17, [range(18, 55)]) },
      b: { 0: [1] },
    })
    expect(projectCoverage(reference, child).b).toEqual({ 0: [1] })
  })

  it('adds the hits of each arm to the same arm', () => {
    const arms = [range(4, 6), range(5, 6)]
    const reference = file({ branchMap: { 0: branch('cond-expr', 3, arms) }, b: { 0: [1, 0] } })
    const child = file({
      branchMap: { 0: branch('cond-expr', 3, [range(4, 7), range(5, 7)]) },
      b: { 0: [0, 3] },
    })
    expect(projectCoverage(reference, child).b).toEqual({ 0: [1, 3] })
  })

  it('keeps apart branches of another kind that start at the same place', () => {
    const reference = file({ branchMap: { 0: branch('if', 3, [range(3, 2)]) }, b: { 0: [0] } })
    const child = file({ branchMap: { 0: branch('binary-expr', 3, [range(3, 9)]) }, b: { 0: [1] } })
    expect(projectCoverage(reference, child).b).toEqual({ 0: [0], 1: [1] })
  })
})

describe('malformed coverage', () => {
  it('skips a child entry with no hit count', () => {
    const reference = file({ statementMap: { 0: range(3, 2) }, s: { 0: 0 } })
    const child = file({ statementMap: { 0: range(3, 2) }, s: {} })
    expect(projectCoverage(reference, child).s).toEqual({ 0: 0 })
  })

  it('keeps a child entry apart from a reference entry that has no hit count', () => {
    const reference = file({ statementMap: { 0: range(3, 2) }, s: {} })
    const child = file({ statementMap: { 0: range(3, 2) }, s: { 0: 1 } })
    expect(Object.values(projectCoverage(reference, child).s)).toEqual([1])
  })
})
