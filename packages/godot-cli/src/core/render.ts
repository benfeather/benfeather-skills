// Plain-text rendering of operation results for agents and people. JSON stays the machine
// contract (`--json`, MCP structuredContent); this is what a reader's context window receives.

import type { Result } from '@benfeather-skills/engine-runtime'

import { splitSpill } from '../output/spill.ts'
import { carriedVerdict } from '../verdict/verdict-line.ts'
import { present } from './narrow.ts'
import { operations } from './operations.ts'

const MAX_STRING = 3000
const MAX_ITEMS = 200

type Plain = Record<string, unknown>
const isPlain = (value: unknown): value is Plain =>
  typeof value === 'object' && value !== null && !Array.isArray(value)
const isScalar = (value: unknown) => value === null || typeof value !== 'object'

/**
 * Shortens absolute paths under the checkout to repository-relative ones.
 * @param text - The text.
 * @param root - The root folder.
 * @returns The text.
 */
function relativize(text: string, root: string): string {
  return root ? text.replaceAll(`${root}/`, '').replaceAll(root, '.') : text
}

/**
 * Keeps the end of long output, where engines and linters print their verdicts.
 * @param text - The text.
 * @param max - The most.
 * @returns The text.
 */
function tail(text: string, max = MAX_STRING): string {
  const trimmed = text.trimEnd()
  if (trimmed.length <= max) return trimmed
  const kept = trimmed.slice(-max)
  return `… ${trimmed.length - max} earlier characters elided; see the log\n${kept.slice(kept.indexOf('\n') + 1)}`
}

function scalar(value: unknown): string {
  if (typeof value === 'string') return value
  if (value === null || value === undefined) return '-'
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint')
    return String(value)
  return JSON.stringify(value)
}

function block(text: string, indent: string): string {
  return tail(text)
    .split('\n')
    .map((line) => `${indent}  ${line}`)
    .join('\n')
}

function inline(value: readonly unknown[]): string | null {
  if (!value.every((item) => isScalar(item))) return null
  const text = value.map((item) => scalar(item)).join(' ')
  return text.length <= 100 && !text.includes('\n') ? text : null
}

function arrayLines(value: readonly unknown[], indent: string): string[] {
  const out: string[] = []
  for (const item of value.slice(0, MAX_ITEMS)) {
    if (isScalar(item)) out.push(`${indent}- ${scalar(item)}`)
    else {
      const [first = '', ...rest] = lines(item, `${indent}  `)
      out.push(`${indent}- ${first.trimStart()}`, ...rest)
    }
  }
  if (value.length > MAX_ITEMS) out.push(`${indent}… ${value.length - MAX_ITEMS} more`)
  return out
}

function entryLines(key: string, item: unknown, indent: string): string[] {
  if (item === undefined || item === '') return []
  if (typeof item === 'string' && item.includes('\n'))
    return [`${indent}${key}:`, block(item, indent)]
  if (isScalar(item)) return [`${indent}${key}: ${scalar(item)}`]
  if (Array.isArray(item)) {
    if (item.length === 0) return []
    const short = inline(item)
    if (short !== null) return [`${indent}${key}: ${short}`]
  } else if (isPlain(item) && Object.keys(item).length === 0) return []
  return [`${indent}${key}:`, ...lines(item, `${indent}  `)]
}

function lines(value: unknown, indent: string): string[] {
  if (Array.isArray(value)) return arrayLines(value, indent)
  if (isPlain(value)) return Object.entries(value).flatMap(([k, v]) => entryLines(k, v, indent))
  // Never a string, which renderValue and entryLines take whole: a number or a flag.
  return [`${indent}${scalar(value)}`]
}

/**
 * Renders any JSON-shaped value as indented `key: value` text.
 * @param value - The value.
 * @returns The text.
 */
export function renderValue(value: unknown): string {
  if (value === null || value === undefined) return ''
  if (typeof value === 'string') return tail(value)
  return lines(value, '').join('\n')
}

export interface Step {
  readonly step: string
  readonly ok: boolean
  readonly seconds?: number
  readonly data?: unknown
  readonly error?: unknown
}

/**
 * A failed subprocess's details: its command, the tail of its output, its log, and its admission's
 * note (a claim that took a whole pool), which explains a run that failed for want of memory.
 * @param head - The head.
 * @param details - The details.
 * @param output - The output.
 * @returns A failed subprocess's details.
 */
function processError(head: string, details: Readonly<Plain>, output: string): string {
  // requireSuccess already cut a long command to 9 parts with a marker; cut only longer ones.
  const command = Array.isArray(details['command'])
    ? details['command'].map((part) => scalar(part))
    : []
  const shown =
    command.length > 9
      ? `${command.slice(0, 6).join(' ')} … (${command.length - 6} more)`
      : command.join(' ')
  const log = typeof details['log'] === 'string' ? `\n  log: ${details['log']}` : ''
  const note = typeof details['note'] === 'string' ? `\n  note: ${details['note']}` : ''
  return `${head}\n  command: ${shown}\n${block(tail(output, 1500), '')}${log}${note}`
}

/**
 * An error as text; a failed subprocess shows its command, output tail and log.
 * @param error - The error.
 * @returns An error as text.
 */
export function renderError(error: unknown): string {
  if (!isPlain(error)) return scalar(error)
  const details = isPlain(error['details']) ? error['details'] : null
  const head = `${scalar(error['code'])}: ${scalar(error['message'])}`
  if (details && typeof details['output'] === 'string')
    return processError(head, details, details['output'])
  // A verdict's message is its text, the first failures in full; --json holds every case.
  if (details && isPlain(details['verdict'])) return head
  const { rest: others, lines: spill } = splitSpill(error['details'])
  const rest = [others === null || others === undefined ? '' : renderValue(others), ...spill]
    .filter((text) => text !== '')
    .join('\n')
  return rest ? `${head}\n${rest.replaceAll(/^/gmu, '  ')}` : head
}

/**
 * The files a passed step says it changed, such as a fix's rewrites, after its name.
 * @param data - The data.
 * @returns The files a passed step says it changed, such as a fix's rewrites, after its name.
 */
function changedNote(data: unknown): string {
  if (!isPlain(data) || !Array.isArray(data['changed']) || data['changed'].length === 0) return ''
  return `  changed ${data['changed'].map((path) => scalar(path)).join(', ')}`
}

/**
 * What a step says about how it ran, after its time: its note (which tests it ran and why), else a
 * verdict it carries of nothing ran, saying why.
 * @param data - The data.
 * @returns What a step says about how it ran, after its time.
 */
function stepNote(data: unknown): string {
  if (isPlain(data) && typeof data['note'] === 'string') return `  ${data['note']}`
  const verdict = carriedVerdict(data)
  return verdict?.outcome === 'nothing ran' ? `  ${verdict.line}` : ''
}

/**
 * The notes of the steps that give one, a line each, as the commit hook prints after PASS.
 * @param steps - The steps.
 * @returns The notes of the steps that give one, a line each, as the commit hook prints after PASS.
 */
export function stepNotes(steps: readonly Step[]): string {
  return steps
    .filter((s) => s.ok && stepNote(s.data) !== '')
    .map((s) => `${s.step}:${stepNote(s.data).slice(1)}`)
    .join('\n')
}

/**
 * One line per gate step, with how long each that passed took and the error of each that failed.
 * @param steps - The steps.
 * @returns One line per gate step, with how long each that passed took and the error of each that
 *   failed.
 */
export function renderSteps(steps: readonly Step[]): string {
  return steps
    .map((s) =>
      s.ok
        ? `ok    ${s.step}${s.seconds === undefined ? '' : `  ${s.seconds} s`}${changedNote(s.data)}${stepNote(s.data)}`
        : `FAIL  ${s.step}  ${renderError(s.error).replaceAll('\n', '\n      ')}`,
    )
    .join('\n')
}

export function isSteps(value: unknown): value is Step[] {
  return Array.isArray(value) && value.every((s) => isPlain(s) && typeof s['step'] === 'string')
}

/**
 * The names of the failed cases a failure's details carry with its verdict, if any.
 * @param details - The details.
 * @returns The names of the failed cases a failure's details carry with its verdict, if any.
 */
export function failedCases(details: unknown): readonly string[] {
  return (carriedVerdict(details)?.cases ?? []).filter((c) => !c.ok).map((c) => c.name)
}

/**
 * A result's job line, saying it failed when it did, or '' for a result with no job.
 * @param result - The result.
 * @returns A result's job line, saying it failed when it did, or '' for a result with no job.
 */
export function jobLine(result: Result): string {
  const failed = result.ok ? '' : ` failed: ${present(result.error, 'an error').code}`
  return result.jobId === null || result.jobId === '' ? '' : `job: ${result.jobId}${failed}`
}

/**
 * A passed result's job line and the log its data names, for text that shows none of its data
 * (`--quiet`): a pass's prints are in that log, so the reader needs where it is.
 * @param result - The result.
 * @param root - The root folder.
 * @returns A passed result's job line and the log its data names, for text that shows none of its
 *   data.
 */
export function passedJob(result: Result, root: string): string {
  const log =
    isPlain(result.data) && typeof result.data['log'] === 'string' ? result.data['log'] : ''
  const lines = [jobLine(result), log === '' ? '' : `log: ${log}`].filter((line) => line !== '')
  return relativize(lines.join('\n'), root)
}

/**
 * The plain-text form of a result, for the CLI's default output and MCP text content.
 * @param result - The result.
 * @param root - The root folder.
 * @returns The plain-text form of a result, for the CLI's default output and MCP text content.
 */
export function renderResult(result: Result, root: string): string {
  // The job line comes last; a failure's says so, so read through tail it is no started job.
  const line = jobLine(result)
  const job = line === '' ? '' : `\n${line}`
  if (result.ok) {
    const op =
      result.operation === null || result.operation === ''
        ? undefined
        : operations.get(result.operation)
    const { rest, lines: spill } = splitSpill(result.data)
    const body = op?.text ? op.text(rest) : renderValue(rest)
    const text = [body || `${result.operation ?? 'operation'}: ok`, ...spill].join('\n')
    return relativize(`${text}${job}`, root)
  }
  return relativize(`${renderError(present(result.error, 'an error'))}${job}`, root)
}
