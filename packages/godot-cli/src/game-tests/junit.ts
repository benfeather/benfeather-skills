import { basename } from 'node:path'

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
 */
export function parseJunit(xml: string, output = ''): Map<string, JunitCase[]> {
  const suites = new Map<string, JunitCase[]>()
  const logged = xml.includes('<skipped') ? summaryFailures(output) : undefined
  for (const suite of xml.matchAll(/<testsuite name="([^"]*)"[^>]*>([\s\S]*?)<\/testsuite>/gu)) {
    const name = suite[1] ?? ''
    const cases = [...(suite[2] ?? '').matchAll(/<testcase ([^>]*)>([\s\S]*?)<\/testcase>/gu)].map(
      ([, attributes, body]) => {
        const failure = /<failure[^>]*><!\[CDATA\[([\s\S]*?)\]\]><\/failure>/u.exec(body ?? '')?.[1]
        const test = /name="([^"]*)"/u.exec(attributes ?? '')?.[1] ?? '?'
        const pending = (body ?? '').includes('<skipped')
        return {
          name: test,
          failure:
            failure?.replaceAll(/\s+/gu, ' ').trim() ??
            (pending ? logged?.get(`${name}.${test}`) : undefined),
          seconds: Number(/time="([^"]*)"/u.exec(attributes ?? '')?.[1] ?? 0),
        }
      },
    )
    suites.set(name, [...(suites.get(name) ?? []), ...cases])
  }
  return suites
}

/** The first SCRIPT ERROR the output gives at the test's path, which kept GUT from loading it. */
function loadError(text: string, test: string): string | undefined {
  const lines = text.split('\n')
  const at = lines.findIndex((line, i) => i > 0 && line.includes(`res://${test}:`))
  const error = at > 0 ? (lines[at - 1] ?? '').trim() : ''
  return error.startsWith('SCRIPT ERROR') ? error : undefined
}

/** Why a test file has no verdict in the report: the run's problem, or why GUT didn't load it. */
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

/** A test file's verdict from its suites in the report. */
export function fileVerdict(
  test: string,
  suites: ReadonlyMap<string, readonly JunitCase[]> | null,
  text: string,
  problem: string | undefined,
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

/** A `<testsuites>` attribute's number, 0 when it is missing. */
const suitesCount = (head: string, name: string): number =>
  Number(new RegExp(`\\b${name}="(\\d+)"`, 'u').exec(head)?.[1] ?? 0)

/**
 * GUT's JUnit reports of several processes as one: every report's suites in order, under one
 * `<testsuites>` whose tests and failures are their sums. A report with no `<testsuites>` adds
 * none.
 */
export function mergeJunit(reports: readonly string[]): string {
  let tests = 0
  let failures = 0
  const suites = reports.flatMap((xml) => {
    const match = /<testsuites\b([^>]*)>([\s\S]*?)<\/testsuites>/u.exec(xml)
    if (match === null) return []
    tests += suitesCount(match[1] ?? '', 'tests')
    failures += suitesCount(match[1] ?? '', 'failures')
    return [(match[2] ?? '').replaceAll(/^\n+|\s+$/gu, '')]
  })
  return `<?xml version="1.0" encoding="UTF-8"?>\n<testsuites name="GutTests" failures="${failures}" tests="${tests}" >\n${suites.join('\n')}\n</testsuites>\n`
}
