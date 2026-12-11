import { basename } from 'node:path'

import { present } from '../core/narrow.ts'
import { summaryFailures } from './gut-summary.ts'

// GUT's JUnit XML report (-gjunit_xml_file), read into each test file's verdict.

/** One test file's verdict from a GUT run. */
export interface GateTestResult {
  readonly test: string
  readonly ok: boolean
  /** How many of its test functions ran, and passed. */
  readonly ran: number
  readonly passed: number
  /** Its test functions' seconds, together. */
  readonly seconds: number
  /** Each failed test function with its assertion, or why none of its tests ran. */
  readonly failures: readonly string[]
}

/** A test function's verdict in GUT's JUnit XML. */
export interface JunitCase {
  readonly name: string
  readonly failure: string | undefined
  readonly seconds: number
}

/**
 * GUT's JUnit XML: each test suite (a test file, or an inner class of one) with its cases. A case
 * the report gives as pending takes its failure from the run's output, GUT's Run Summary, when it
 * failed too, as the report leaves that out (#328).
 * @param xml - The XML.
 * @param output - The output.
 * @returns GUT's JUnit XML.
 */
export function parseJunit(xml: string, output = ''): Map<string, JunitCase[]> {
  const suites = new Map<string, JunitCase[]>()
  const logged = xml.includes('<skipped') ? summaryFailures(output) : undefined
  for (const suite of xml.matchAll(/<testsuite name="([^"]*)"[^>]*>([\s\S]*?)<\/testsuite>/gu)) {
    const name = present(suite[1], "a suite's name")
    const testcases = present(suite[2], "a suite's body")
    const cases = [...testcases.matchAll(/<testcase ([^>]*)>([\s\S]*?)<\/testcase>/gu)].map(
      (testcase) => {
        const attributes = present(testcase[1], "a case's attributes")
        const body = present(testcase[2], "a case's body")
        const failure = /<failure[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/failure>/u.exec(body)?.[1]
        const test = /name="([^"]*)"/u.exec(attributes)?.[1] ?? '?'
        return {
          name: test,
          failure:
            failure?.replaceAll(/\s+/gu, ' ').trim() ??
            (body.includes('<skipped') ? logged?.get(`${name}.${test}`) : undefined),
          seconds: Number(/time="([^"]*)"/u.exec(attributes)?.[1] ?? 0),
        }
      },
    )
    suites.set(name, [...(suites.get(name) ?? []), ...cases])
  }
  return suites
}

/**
 * The first SCRIPT ERROR the output gives at the test's path, which kept GUT from loading it.
 *
 * @param text - The run's output.
 * @param test - The test file.
 * @returns The error's line, if the output has one.
 */
function loadError(text: string, test: string): string | undefined {
  const at = `res://${test}:`
  const lines = text.split('\n')
  return lines
    .find(
      (line, i) => line.trim().startsWith('SCRIPT ERROR') && lines[i + 1]?.includes(at) === true,
    )
    ?.trim()
}

/**
 * Why a test file has no verdict in the report: the run's problem, or why GUT didn't load it.
 * @param test - The test.
 * @param hasReport - Whether it has report.
 * @param text - The text.
 * @param problem - The problem.
 * @returns Why a test file has no verdict in the report.
 */
function missingReason(
  test: string,
  hasReport: boolean,
  text: string,
  problem: string | undefined,
): string {
  if (!hasReport) return problem ?? 'GUT wrote no report'
  const error = loadError(text, test)
  return `GUT ran none of its tests${error === undefined ? '; see the log' : `: ${error}`}`
}

/**
 * A test file's verdict from its suites in the report.
 * @param test - The test.
 * @param suites - The suites.
 * @param text - The text.
 * @param problem - The problem.
 * @returns A test file's verdict from its suites in the report.
 */
export function fileVerdict(
  test: string,
  suites: ReadonlyMap<string, readonly JunitCase[]> | null,
  text: string,
  problem?: string,
): GateTestResult {
  const cases = [...(suites ?? new Map<string, JunitCase[]>()).entries()]
    .filter(([name]) => name === test || name.startsWith(`${test}.`))
    .flatMap(([, list]) => list)
  const failed = cases.filter((c) => c.failure !== undefined)
  const seconds = Math.round(cases.reduce((sum, c) => sum + c.seconds, 0) * 1000) / 1000
  return {
    test,
    ok: cases.length > 0 && failed.length === 0,
    ran: cases.length,
    passed: cases.length - failed.length,
    seconds,
    failures:
      cases.length === 0
        ? [`${basename(test, '.gd')}: ${missingReason(test, suites !== null, text, problem)}`]
        : failed.map((c) => `${basename(test, '.gd')}.${c.name}: ${c.failure}`),
  }
}

/**
 * A `<testsuites>` attribute's number, 0 when it is missing.
 * @param head - The head.
 * @param name - The name.
 * @returns A `<testsuites>` attribute's number, 0 when it is missing.
 */
const suitesCount = (head: string, name: string): number =>
  Number(new RegExp(`\\b${name}="(\\d+)"`, 'u').exec(head)?.[1] ?? 0)

/**
 * GUT's JUnit reports of several processes as one: every report's suites in order, under one
 * `<testsuites>` whose tests and failures are their sums. A report with no `<testsuites>` adds
 * none.
 * @param reports - The reports.
 * @returns GUT's JUnit reports of several processes as one.
 */
export function mergeJunit(reports: readonly string[]): string {
  let tests = 0
  let failures = 0
  const suites = reports.flatMap((xml) => {
    const match = /<testsuites\b([^>]*)>([\s\S]*?)<\/testsuites>/u.exec(xml)
    if (match === null) return []
    const head = present(match[1], "the report's attributes")
    tests += suitesCount(head, 'tests')
    failures += suitesCount(head, 'failures')
    return [present(match[2], "the report's suites").replaceAll(/^\n+|\s+$/gu, '')]
  })
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="GutTests" failures="${failures}" tests="${tests}" >\n${suites.join('\n')}\n</testsuites>\n`
}
