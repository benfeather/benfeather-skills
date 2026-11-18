// RFC 6902 JSON Patch over a parsed JSON document: add, remove, replace, move, copy and test, each
// at an RFC 6901 pointer. A patch applies whole or not at all: the input is never changed.
import { ToolError } from 'dev-runtime'
import { z } from 'zod'

const pointer = z.string().regex(/^(\/.*)?$/u, 'a JSON pointer, such as /materials/0/name')

/** One operation of a JSON Patch. */
export const patchOperation = z.discriminatedUnion('op', [
  z.object({ op: z.literal('add'), path: pointer, value: z.unknown() }).strict(),
  z.object({ op: z.literal('remove'), path: pointer }).strict(),
  z.object({ op: z.literal('replace'), path: pointer, value: z.unknown() }).strict(),
  z.object({ op: z.literal('move'), from: pointer, path: pointer }).strict(),
  z.object({ op: z.literal('copy'), from: pointer, path: pointer }).strict(),
  z.object({ op: z.literal('test'), path: pointer, value: z.unknown() }).strict(),
])
/** A JSON Patch: its operations, applied in order. */
export type JsonPatch = readonly z.output<typeof patchOperation>[]

type Container = Record<string, unknown> | unknown[]

const failed = (why: string) => new ToolError('PATCH_FAILED', why)

/** A pointer's reference tokens, unescaped (~1 is /, ~0 is ~). */
function tokens(path: string): string[] {
  return path === ''
    ? []
    : path
        .slice(1)
        .split('/')
        .map((token) => token.replaceAll('~1', '/').replaceAll('~0', '~'))
}

// Array.isArray does not narrow a readonly array out of a union.
const isList = (value: unknown): value is readonly unknown[] => Array.isArray(value)

const isContainer = (value: unknown): value is Container =>
  value !== null && typeof value === 'object'

/** An array index token: digits without a leading zero, or - (the end) when allowed. */
function arrayIndex(array: readonly unknown[], token: string, path: string, end: boolean): number {
  if (token === '-' && end) return array.length
  if (!/^(0|[1-9]\d*)$/u.test(token)) throw failed(`${path}: ${token} is not an array index`)
  const index = Number(token)
  if (index > array.length || (!end && index === array.length))
    throw failed(`${path}: index ${index} is past the array's end (${array.length})`)
  return index
}

function child(
  container: Readonly<Record<string, unknown>> | readonly unknown[],
  token: string,
  path: string,
): unknown {
  if (isList(container)) return container[arrayIndex(container, token, path, false)]
  if (!Object.hasOwn(container, token)) throw failed(`${path}: no member ${token}`)
  return container[token]
}

/** The value the tokens lead to from the document's root. */
function walk(document: unknown, path: readonly string[], pointerText: string): unknown {
  let value = document
  for (const token of path) {
    if (!isContainer(value))
      throw failed(`${pointerText}: ${token} is inside a value with no members`)
    value = child(value, token, pointerText)
  }
  return value
}

const valueAt = (document: unknown, path: string): unknown => walk(document, tokens(path), path)

/** The container a pointer's last token lives in, and that token. */
function parentOf(document: unknown, path: string): { parent: Container; key: string } {
  const all = tokens(path)
  const key = all.at(-1)
  const parent = walk(document, all.slice(0, -1), path)
  if (key === undefined || !isContainer(parent)) throw failed(`${path}: has no parent to change`)
  return { parent, key }
}

function add(document: unknown, path: string, value: unknown): unknown {
  if (path === '') return value
  const { parent, key } = parentOf(document, path)
  if (Array.isArray(parent)) parent.splice(arrayIndex(parent, key, path, true), 0, value)
  else parent[key] = value
  return document
}

function remove(document: unknown, path: string): unknown {
  if (path === '') throw failed('remove cannot remove the whole document')
  const { parent, key } = parentOf(document, path)
  if (Array.isArray(parent)) parent.splice(arrayIndex(parent, key, path, false), 1)
  else if (Object.hasOwn(parent, key)) Reflect.deleteProperty(parent, key)
  else throw failed(`${path}: no member ${key}`)
  return document
}

/** Whether two JSON values are equal, member by member. */
function equal(a: unknown, b: unknown): boolean {
  if (!isContainer(a) || !isContainer(b)) return a === b
  if (Array.isArray(a) !== Array.isArray(b)) return false
  const keys = Object.keys(a)
  return (
    keys.length === Object.keys(b).length &&
    keys.every((key) => Object.hasOwn(b, key) && equal(Reflect.get(a, key), Reflect.get(b, key)))
  )
}

function step(document: unknown, operation: z.output<typeof patchOperation>): unknown {
  switch (operation.op) {
    case 'add':
      return add(document, operation.path, structuredClone(operation.value))
    case 'remove':
      return remove(document, operation.path)
    case 'replace':
      valueAt(document, operation.path)
      return add(remove(document, operation.path), operation.path, structuredClone(operation.value))
    case 'move': {
      if (operation.path.startsWith(`${operation.from}/`))
        throw failed(`move cannot put ${operation.from} inside itself`)
      const value = valueAt(document, operation.from)
      return add(remove(document, operation.from), operation.path, value)
    }
    case 'copy':
      return add(document, operation.path, structuredClone(valueAt(document, operation.from)))
    case 'test':
      if (!equal(valueAt(document, operation.path), operation.value))
        throw failed(
          `test failed: ${operation.path} is ${JSON.stringify(valueAt(document, operation.path))}`,
        )
      return document
    default:
      return operation satisfies never
  }
}

/**
 * The document with the patch applied, in order; the given document is left as it was.
 *
 * @throws ToolError PATCH_FAILED naming the operation (from 0) that could not apply, and why.
 */
export function applyPatch(document: unknown, patch: JsonPatch): unknown {
  let result = structuredClone(document)
  for (const [index, operation] of patch.entries()) {
    try {
      result = step(result, operation)
    } catch (error) {
      if (!(error instanceof ToolError)) throw error
      throw failed(`operation ${index} (${operation.op}): ${error.message}`)
    }
  }
  return result
}
