// The command line an operation is given, parsed into its input: Node's strict parser, as
// citty's argument model has no repeatable arrays, literal --no-godot or structured --input.
import { readFileSync } from 'node:fs'
import { parseArgs } from 'node:util'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { present } from './narrow.ts'
import type { Operation } from './operations.ts'
import { errorMessage } from './error-message.ts'

// The parts of an input field's JSON Schema the command line reads.
const fieldSchema = z.object({
  /** A JSON Schema type, or a list of them: a nullable field's type and null. */
  type: z.union([z.string(), z.array(z.string())]).optional(),
  get anyOf(): z.ZodOptional<z.ZodArray<typeof fieldSchema>> {
    return z.array(fieldSchema).optional()
  },
  get items(): z.ZodOptional<typeof fieldSchema> {
    return fieldSchema.optional()
  },
  description: z.string().optional(),
})
export type Field = z.infer<typeof fieldSchema>
export type Fields = Readonly<Record<string, Field>>
type Input = Readonly<Record<string, unknown>>
type ParserOptions = Readonly<
  Record<string, Readonly<{ type: 'string' | 'boolean'; multiple?: boolean }>>
>

export function fields(op: Operation): Fields {
  return z
    .object({ properties: z.record(z.string(), fieldSchema) })
    .parse(z.toJSONSchema(op.schema, { io: 'input' })).properties
}
const fieldTypes = (field: Field): readonly string[] =>
  field.type === undefined
    ? (field.anyOf ?? []).flatMap((option) => fieldTypes(option))
    : [field.type].flat()

/**
 * A field's type, other than null: the first its type list or its union of schemas names.
 * @param field - The field.
 * @returns A field's type, other than null.
 */
export const fieldType = (field: Field): string | undefined =>
  fieldTypes(field).find((type) => type !== 'null')
export function flag(name: string): string {
  return name.replaceAll(/[A-Z]/gu, (char) => `-${char.toLowerCase()}`)
}
function arrayInput(value: unknown): unknown[] {
  return Array.isArray(value) ? (value as unknown[]) : []
}
// A flag's value parsed as JSON, or INVALID_ARGUMENT naming the flag, what it takes and the value.
function json(name: string, value: string, takes: string): unknown {
  try {
    return JSON.parse(value) as unknown
  } catch (error) {
    throw new ToolError(
      'INVALID_ARGUMENT',
      `--${flag(name)} takes JSON, ${takes}, not ${value}: ${errorMessage(error)}`,
    )
  }
}
function convert(name: string, field: Field, value: string): unknown {
  const type = fieldType(field)
  if (type === 'number' || type === 'integer') return Number(value)
  return type === 'object' ? json(name, value, 'an object') : value
}

// The items one value of an array field adds: itself, or for an array of objects (mcp call's
// --calls), the JSON object it holds or each one of the JSON array it holds.
function arrayItems(name: string, field: Field, value: string): unknown[] {
  if (field.items === undefined || fieldType(field.items) !== 'object') return [value]
  const parsed = json(name, value, 'an object or an array of objects')
  return Array.isArray(parsed) ? parsed : [parsed]
}

function normalizeBooleans(args: readonly string[], options: ParserOptions): string[] {
  return args.map((arg) => {
    const match = /^--([^=]+)=(.*)$/u.exec(arg)
    const [, name, value] = match ?? []
    if (name === undefined || value === undefined || options[name]?.type !== 'boolean') return arg
    if (!['true', 'false'].includes(value))
      throw new ToolError('INVALID_ARGUMENT', `${arg} must be true or false.`)
    return `--${name}`
  })
}

const optionName = (arg: string) => /^--([^=]+)/u.exec(arg)?.[1]

// A word shaped as a flag (--name, -n), unlike a Markdown list's "- item" or a negative number.
const flagShaped = (word: string) => /^--?[A-Za-z]/u.test(word)

/**
 * Joins a flag to a value starting with a dash, such as a Markdown list given to merge --after,
 * which Node's strict parser refuses as ambiguous. A word shaped as a flag is never such a value:
 * one the operation doesn't take is refused as unknown, naming the --flag=-value form.
 * @param op - The operation.
 * @param args - The arguments.
 * @param options - Its options.
 * @returns The texts.
 */
function joinDashValues(op: Operation, args: readonly string[], options: ParserOptions): string[] {
  const joined: string[] = []
  for (let i = 0; i < args.length; i++) {
    const arg = present(args[i], 'an argument')
    const value = args[i + 1]
    const takesValue = !arg.includes('=') && options[optionName(arg) ?? '']?.type === 'string'
    if (!takesValue || value?.startsWith('-') !== true) joined.push(arg)
    else if (options[optionName(value) ?? ''] !== undefined) joined.push(arg)
    else if (flagShaped(value)) throw unknownValue(op, { arg, value }, options)
    else {
      joined.push(`${arg}=${value}`)
      i++
    }
  }
  return joined
}

// A string flag followed by a word shaped as a flag the operation doesn't take: an unknown flag,
// not the value, which goes joined to its flag when it truly starts with a dash.
function unknownValue(
  op: Operation,
  { arg, value }: Readonly<{ arg: string; value: string }>,
  options: ParserOptions,
): ToolError {
  const unknown = unknownOption(op, `Unknown option '${value}'`, options)
  return new ToolError(
    'INVALID_ARGUMENT',
    `${unknown} ${arg} takes a value, and an unknown flag is none: give ${arg} its value, or pass a value that starts with a dash joined to it, as ${arg}=${value}.`,
  )
}

// An unknown flag before job start's -- is most often the operation's own, given too early; any
// other that begins a known one (--col for --columns) is most often it shortened, and one a known
// one begins (--output for --out) most often it lengthened.
function unknownOption(op: Operation, message: string, options: ParserOptions): string {
  const option = /^Unknown option '([^']+)'/u.exec(message)?.[1]
  if (option === undefined) return message
  if (option === '--forward' && 'forward' in fields(op)) return forwardFlag(op)
  if (op.name === 'job start')
    return `Unknown option '${option}' for job start: the operation's own flags go after --, as in job start "scenario run" -- look_shots --repeat 2.`
  const near = Object.keys(options)
    .map((name) => `--${name}`)
    .filter(
      (known) => option.startsWith('--') && (known.startsWith(option) || option.startsWith(known)),
    )
  return near.length === 0
    ? `Unknown option '${option}' for ${op.name}: it takes no such flag. Run godot-cli ${op.name} --help for the flags it takes.`
    : `Unknown option '${option}' for ${op.name}: did you mean ${near.join(' or ')}?`
}

// forward is never a flag: a --forward value is one word, never split, so its command line would
// reach the operation as one unreadable argument.
function forwardFlag(op: Operation): string {
  const example =
    op.name === 'job start'
      ? 'job start "animation sweep" -- idle --legs moves'
      : `${op.name} ... -- ARGS`
  return `Unknown option '--forward' for ${op.name}: give its arguments after --, one word each, as in ${example}.`
}

function strictParse(op: Operation, args: readonly string[], options: ParserOptions) {
  try {
    return parseArgs({
      args: normalizeBooleans(args, options),
      options,
      strict: true,
      allowPositionals: true,
      tokens: true,
    })
  } catch (error) {
    throw new ToolError('INVALID_ARGUMENT', unknownOption(op, errorMessage(error), options))
  }
}
type Token = Readonly<ReturnType<typeof strictParse>['tokens'][number]>

export const INPUT_HELP = 'Read structured input from JSON file or stdin (-)'

function structuredInput(op: Operation, source: unknown): Record<string, unknown> {
  if (typeof source !== 'string') return {}
  let text: string
  try {
    text = readFileSync(source === '-' ? 0 : source, 'utf8')
  } catch (error) {
    throw new ToolError(
      'INVALID_ARGUMENT',
      `--input takes the path of a JSON file (or - for stdin), not the JSON itself: ${errorMessage(error)}`,
    )
  }
  const parsed = z.record(z.string(), z.unknown()).safeParse(JSON.parse(text))
  if (!parsed.success) throw new ToolError('INVALID_ARGUMENT', '--input must contain an object.')
  const { data } = parsed
  // An operation with an input field of its own (job start) takes the file as its whole input,
  // {operation, input, forward}; a file holding other keys is the inner operation's own input.
  const properties = fields(op)
  if ('input' in properties && Object.keys(data).some((key) => !(key in properties)))
    return { input: data }
  return data
}

// Arguments meant for after -- (network run's command, a game's options), most often through job
// start; or an unquoted `job start scenario run x`, as job start's operation is one positional.
function strayArguments(op: Operation, stray: readonly string[]): ToolError {
  const hint =
    op.name === 'job start'
      ? ' Quote the operation\'s name and give its own command line after --, as in job start "scenario run" -- look_shots.'
      : ` Its own arguments go after --; under job start, after a second --: job start "${op.name}" -- -- ARGS.`
  return new ToolError(
    'INVALID_ARGUMENT',
    `Unexpected positional arguments for ${op.name}: ${stray.join(' ')}.${fields(op)['forward'] ? hint : ''}`,
  )
}

function withPositionals(
  op: Operation,
  positionals: readonly string[],
  input: Input,
): Record<string, unknown> {
  const properties = fields(op)
  const result = { ...input }
  // A positional field given by its flag (image diff --a x.png y.png) takes no positional, so
  // the positionals fill the fields after it rather than overwriting it.
  const open = op.positional.filter(
    (name) =>
      fieldType(present(properties[name], 'a field')) === 'array' || result[name] === undefined,
  )
  for (const [index, name] of open.entries()) {
    const field = present(properties[name], 'a field')
    const value = positionals[index]
    if (fieldType(field) === 'array') {
      if (value !== undefined)
        result[name] = [
          ...arrayInput(result[name]),
          ...positionals.slice(index).flatMap((item) => arrayItems(name, field, item)),
        ]
      return result
    }
    if (value !== undefined) result[name] = convert(name, field, value)
  }
  if (positionals.length > open.length) throw strayArguments(op, positionals.slice(open.length))
  return result
}

function parserOptions(properties: Fields): {
  options: ParserOptions
  names: Map<string, string>
} {
  const options: Record<string, { type: 'string' | 'boolean'; multiple?: boolean }> = {
    input: { type: 'string' },
  }
  const names = new Map<string, string>()
  for (const [name, field] of Object.entries(properties)) {
    // --input always names the structured input file; a field called input (job start's) is set
    // inside that file, not by the flag. forward is the words after --, never a flag.
    if (name === 'input' || name === 'forward') continue
    for (const alias of new Set([name, flag(name)])) {
      names.set(alias, name)
      options[alias] = {
        type: fieldType(field) === 'boolean' ? 'boolean' : 'string',
        multiple: fieldType(field) === 'array',
      }
    }
  }
  return { options, names }
}

function withOptions(
  input: Input,
  properties: Fields,
  scan: Readonly<{
    names: ReadonlyMap<string, string>
    tokens: readonly Token[]
    args: readonly string[]
  }>,
): Record<string, unknown> {
  const result = { ...input }
  for (const token of scan.tokens) {
    if (token.kind !== 'option') continue
    const name = scan.names.get(token.name)
    if (name === undefined || name === '') continue
    const field = present(properties[name], 'a field')
    if (fieldType(field) === 'array')
      result[name] = [
        ...arrayInput(result[name]),
        ...arrayItems(name, field, present(token.value, 'an array value')),
      ]
    else
      result[name] =
        token.value === undefined
          ? !present(scan.args[token.index], 'an argument').endsWith('=false')
          : convert(name, field, token.value)
  }
  return result
}

export function parseArguments(op: Operation, args: readonly string[]): Record<string, unknown> {
  const properties = fields(op)
  const { options, names } = parserOptions(properties)
  const separator = args.indexOf('--')
  const before = joinDashValues(op, separator < 0 ? args : args.slice(0, separator), options)
  const parsed = strictParse(op, before, options)
  const structured = structuredInput(op, parsed.values['input'])
  const input = withPositionals(
    op,
    parsed.positionals,
    withOptions(structured, properties, { names, tokens: parsed.tokens, args: before }),
  )
  if (separator >= 0) input['forward'] = forwarded(op, properties, args.slice(separator + 1))
  return input
}

// Only an operation with a forward field reads the words after --; any other names them, rather
// than its schema refusing a forward key the caller never typed.
function forwarded(op: Operation, properties: Fields, after: readonly string[]): readonly string[] {
  if ('forward' in properties) return after
  throw new ToolError(
    'INVALID_ARGUMENT',
    `${op.name} reads nothing after --, so these went unread: ${after.join(' ') || '(none)'}. Give them before the --, or drop it.`,
  )
}
