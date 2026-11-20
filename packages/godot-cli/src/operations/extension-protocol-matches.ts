import { z } from 'zod'

import type { Call } from './mcp.ts'

const refreshReply = z.array(
  z.object({
    name: z.string(),
    result: z.object({
      isError: z.boolean().optional(),
      content: z.array(z.object({ text: z.string() })),
    }),
  }),
)

const command = z.object({
  method: z.string(),
  // Grouped commands need discover_tools before they can be called.
  group: z.undefined().optional(),
  input_schema: z
    .object({
      type: z.literal('object').optional(),
      properties: z.record(z.string(), z.unknown()).default({}),
      required: z.array(z.string()).default([]),
    })
    .optional(),
})
const registry = z.object({ success: z.literal(true), commands: z.array(z.unknown()) })

const jsonTypes = {
  array: z.array(z.unknown()),
  boolean: z.boolean(),
  integer: z.int(),
  null: z.null(),
  number: z.number(),
  object: z.record(z.string(), z.unknown()),
  string: z.string(),
}
const jsonType = z.enum(['array', 'boolean', 'integer', 'null', 'number', 'object', 'string'])
const property = z.object({ type: z.union([jsonType, z.array(jsonType)]) })

function matches(command: z.infer<typeof command>, call: Call): boolean {
  if (command.method.replaceAll('.', '_') !== call.name) return false
  const schema = command.input_schema
  const sent = Object.entries(call.arguments)
  if (schema === undefined) return sent.length === 0
  const keys = new Set(sent.map(([name]) => name))
  return (
    schema.required.every((name) => keys.has(name)) &&
    sent.every(([name, value]) => {
      if (!Object.hasOwn(schema.properties, name)) return false
      const type = property.safeParse(schema.properties[name]).data?.type
      const allowed = Array.isArray(type) ? type : [type]
      return allowed.some((kind) => kind !== undefined && jsonTypes[kind].safeParse(value).success)
    })
  )
}

/** Checks whether each call can use a directly available command in the toolkit refresh reply. */
export function extensionProtocolMatches(reply: unknown, calls: readonly Call[]): boolean {
  const result = refreshReply
    .safeParse(reply)
    .data?.find((entry) => entry.name === 'extensions_refresh')?.result
  const text = result?.content[0]?.text
  if (result?.isError === true || text === undefined) return false

  let payload: unknown
  try {
    payload = JSON.parse(text)
  } catch {
    return false
  }
  const commands = registry.safeParse(payload).data?.commands
  if (commands === undefined) return false
  const registered = commands.flatMap((raw) => {
    const entry = command.safeParse(raw).data
    return entry === undefined ? [] : [entry]
  })
  return calls.every((call) => registered.some((entry) => matches(entry, call)))
}
