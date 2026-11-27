// The command line's words routed to an operation, and the command tree citty renders usage from.
import { defineCommand, renderUsage, type ArgsDef, type CommandDef } from 'citty'
import { ToolError } from 'dev-runtime'
import { z } from 'zod'

import { type Field, fields, fieldType, flag, INPUT_HELP } from './arguments.ts'
import { present } from './narrow.ts'
import { aliases, deprecationNotice } from './operation-names.ts'
import { callContract, operations, withOperationHint, type Operation } from './operations.ts'

export { parseArguments } from './arguments.ts'

// One field's entry in its command's usage, under the name the usage shows it by.
function fieldArg(op: Operation, name: string, field: Field): [string, ArgsDef[string]] {
  const description = field.description ?? fieldType(field) ?? 'JSON'
  // forward is no flag but the words after --, so its usage shows it there.
  if (name === 'forward') return ['-- args', { type: 'positional', required: false, description }]
  // A positional is also its own flag (image diff --a x.png y.png), which its usage says.
  if (op.positional.includes(name))
    return [
      flag(name),
      {
        type: 'positional',
        required: false,
        description: `${description} Also given as --${flag(name)}.`,
      },
    ]
  const type = fieldType(field) === 'boolean' ? 'boolean' : 'string'
  return [flag(name), { type, required: false, description }]
}

function commandArgs(op: Operation): ArgsDef {
  const args: ArgsDef = {
    input: { type: 'string', description: INPUT_HELP },
    help: { type: 'boolean' },
    schema: { type: 'boolean' },
  }
  const properties = fields(op)
  // A field called input (job start's) lives inside the --input file; its flag keeps the file's
  // meaning, with the field's own description after it.
  if (properties['input'])
    args['input'] = {
      type: 'string',
      description: `${INPUT_HELP}. The file holds this operation's whole input, its input field inside it: ${properties['input'].description ?? ''}`,
    }
  for (const [name, field] of Object.entries(properties)) {
    if (name === 'input') continue
    const [key, arg] = fieldArg(op, name, field)
    args[key] = arg
  }
  return args
}

/** Runs an operation with its raw arguments; `usage` renders its command's help. */
export type RunOperation = (
  op: Operation,
  args: readonly string[],
  usage: () => Promise<string>,
) => Promise<void>

interface CommandNode {
  op?: Operation
  /** The deprecated alias this node's words are, routed to `op`. */
  alias?: string
  readonly children: Map<string, CommandNode>
}

function operationTree(): CommandNode {
  const root: CommandNode = { children: new Map() }
  // The node a name's words lead to, made on the way where missing.
  const nodeAt = (name: string): CommandNode => {
    let parent = root
    for (const word of name.split(' ')) {
      const child = parent.children.get(word) ?? { children: new Map<string, CommandNode>() }
      parent.children.set(word, child)
      parent = child
    }
    return parent
  }
  for (const op of operations.values()) nodeAt(op.name).op = op
  // An operation of the alias's own name, a project's, keeps its words.
  for (const [alias, target] of aliases) {
    const op = operations.get(target)
    if (op === undefined || operations.has(alias)) continue
    Object.assign(nodeAt(alias), { op, alias })
  }
  return root
}

// A group such as `check` has no operation of its own; its help line names its subcommands.
function description(node: Readonly<CommandNode>): string | undefined {
  if (node.alias !== undefined && node.op)
    return `Deprecated: the old name of ${node.op.name}; call ${node.op.name}.`
  const own = node.op?.description
  if ((own !== undefined && own !== '') || node.children.size === 0) return own
  return [...node.children.keys()].join(', ')
}

function command(
  meta: Readonly<{ name: string; description?: string }>,
  node: Readonly<CommandNode>,
): CommandDef {
  const subCommands: Record<string, CommandDef> = Object.fromEntries(
    [...node.children].map(([word, child]): [string, CommandDef] => {
      const about = description(child)
      const childMeta = {
        name: child.alias ?? child.op?.name ?? word,
        ...(about === undefined ? {} : { description: about }),
      }
      return [word, command(childMeta, child)]
    }),
  )
  return defineCommand({
    meta,
    ...(node.op ? { args: commandArgs(node.op) } : {}),
    ...(node.children.size > 0 ? { subCommands } : {}),
  })
}

/** The commands and their flags, for their usage: citty renders it, and routes nothing. */
export function commandTree(): CommandDef {
  const meta = { name: 'godot-dev', description: `Godot repository operations. ${callContract}` }
  return command(meta, operationTree())
}

/** The node argv's leading words lead to, its command, and how many words those are. */
function route(argv: readonly string[]): { node: CommandNode; cmd: CommandDef; depth: number } {
  let node = operationTree()
  let cmd = commandTree()
  let depth = 0
  for (const word of argv) {
    const child = node.children.get(word)
    if (child === undefined) break
    node = child
    cmd = present((cmd.subCommands as Record<string, CommandDef>)[word], 'a subcommand')
    depth++
  }
  return { node, cmd, depth }
}

/**
 * The operation argv names by its own name, with its arguments, when the operations defined so far
 * settle that: its name is followed by a flag or by nothing. A word after it may be a subcommand an
 * extension not yet loaded defines, as `format comments` is format's.
 */
export function namedOperation(
  argv: readonly string[],
): { op: Operation; rest: readonly string[] } | undefined {
  const { node, depth } = route(argv)
  const rest = argv.slice(depth)
  const [next] = rest
  if (node.op === undefined || node.alias !== undefined) return undefined
  return next === undefined || next.startsWith('-') ? { op: node.op, rest } : undefined
}

/**
 * Runs the operation argv's leading words name with the words after them, or prints the usage of
 * the group they name. A command may also own a subcommand: `format file.md` runs format, `format
 * comments file.gd` format comments. Citty's own parser never sees the arguments: it reads a value
 * starting with a dash, such as a Markdown list given to merge --after, as short flags, and throws
 * on some (`true is not iterable` for one holding an underscore).
 */
export async function runCommandLine(argv: readonly string[], run: RunOperation): Promise<void> {
  const { node, cmd, depth } = route(argv)
  const [next] = argv.slice(depth)
  const { op, alias } = node
  if (op) {
    if (alias !== undefined) console.error(deprecationNotice(alias, op.name))
    const ran = run(op, argv.slice(depth), () => renderUsage(cmd))
    // An alias's arguments failed to parse: perhaps the caller meant another operation ending in
    // its word. Under the operation's own name, the name is right and the arguments are wrong.
    await (alias === undefined
      ? ran
      : ran.catch((error: unknown) => {
          throw withOperationHint(error, op.name)
        }))
  } else if (next !== undefined && !next.startsWith('-')) {
    const name = [...argv.slice(0, depth), next].join(' ')
    throw withOperationHint(
      new ToolError('INVALID_ARGUMENT', `Unknown command ${name}. Use godot-dev help.`),
      name,
    )
  } else console.log(await renderUsage(cmd))
}

/** An operation's contract as `--schema` prints it: its input's JSON Schema and how it runs. */
export function schemaText(op: Operation): string {
  const schema = {
    name: op.name,
    description: op.description,
    positional: op.positional,
    inputSchema: z.toJSONSchema(op.schema, { io: 'input' }),
    job: op.job,
    exclusive: op.exclusive,
    developmentShell: op.dev,
  }
  return JSON.stringify(schema, null, 2)
}
