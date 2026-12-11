// The command line's words routed to an operation, and the command tree citty renders usage from.
import { defineCommand, renderUsage, type ArgsDef, type CommandDef } from 'citty'
import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { type Field, fields, fieldType, flag, INPUT_HELP } from './arguments.ts'
import { callContract, operations, withOperationHint, type Operation } from './operations.ts'

export { parseArguments } from './arguments.ts'

// One field's entry in its command's usage, under the name the usage shows it by.
function fieldArg(op: Operation, name: string, field: Field): [string, ArgsDef[string]] {
  const said = field.description ?? fieldType(field) ?? 'JSON'
  // forward is no flag but the words after --, so its usage shows it there.
  if (name === 'forward')
    return ['-- args', { type: 'positional', required: false, description: said }]
  // A positional is also its own flag (image diff --a x.png y.png), which its usage says.
  if (op.positional.includes(name))
    return [
      flag(name),
      {
        type: 'positional',
        required: false,
        description: `${said} Also given as --${flag(name)}.`,
      },
    ]
  const type = fieldType(field) === 'boolean' ? 'boolean' : 'string'
  return [flag(name), { type, required: false, description: said }]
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
  return root
}

// A group such as `check` has no operation of its own; its help line names its subcommands.
function description(node: Readonly<CommandNode>): string {
  const own = node.op?.description ?? ''
  return own !== '' || node.children.size === 0 ? own : [...node.children.keys()].join(', ')
}

function command(
  meta: Readonly<{ name: string; description?: string }>,
  node: Readonly<CommandNode>,
): CommandDef {
  const subCommands: Record<string, CommandDef> = Object.fromEntries(
    [...node.children].map(([word, child]) => [word, childCommand(word, child)]),
  )
  return defineCommand({
    meta,
    ...(node.op ? { args: commandArgs(node.op) } : {}),
    ...(node.children.size > 0 ? { subCommands } : {}),
  })
}

// The command of a node under its parent, named by its operation or else by its word.
function childCommand(word: string, node: Readonly<CommandNode>): CommandDef {
  return command({ name: node.op?.name ?? word, description: description(node) }, node)
}

/**
 * The commands and their flags, for their usage: citty renders it, and routes nothing.
 * @returns The commands and their flags, for their usage.
 */
export function commandTree(): CommandDef {
  const meta = { name: 'godot-cli', description: `Godot repository operations. ${callContract}` }
  return command(meta, operationTree())
}

/**
 * What help prints: the operations' names and descriptions as JSON, or the usage citty renders.
 * @param json - Whether to give it as JSON.
 * @returns What help prints.
 */
export function helpText(json: boolean): Promise<string> {
  if (!json) return renderUsage(commandTree())
  const list = [...operations.values()].map((op) => ({
    name: op.name,
    description: op.description,
  }))
  return Promise.resolve(JSON.stringify({ version: 1, operations: list }))
}

/**
 * Runs the operation argv's leading words name with the words after them, or prints the usage of
 * the group they name. A command may also own a subcommand: `format file.md` runs format, `format
 * comments file.gd` format comments. Citty's own parser never sees the arguments: it reads a value
 * starting with a dash, such as a Markdown list given to merge --after, as short flags, and throws
 * on some (`true is not iterable` for one holding an underscore).
 * @param argv - The command line's arguments.
 * @param run - The run.
 */
export async function runCommandLine(argv: readonly string[], run: RunOperation): Promise<void> {
  let node = operationTree()
  let cmd = commandTree()
  let depth = 0
  for (const word of argv) {
    const child = node.children.get(word)
    if (child === undefined) break
    node = child
    cmd = childCommand(word, child)
    depth++
  }
  const [next] = argv.slice(depth)
  const { op } = node
  if (op) await run(op, argv.slice(depth), () => renderUsage(cmd))
  else if (next !== undefined && !next.startsWith('-')) {
    const name = [...argv.slice(0, depth), next].join(' ')
    throw withOperationHint(
      new ToolError('INVALID_ARGUMENT', `Unknown command ${name}. Use godot-cli help.`),
      name,
    )
  } else {
    // oxlint-disable-next-line eslint/no-console -- usage is the command line's output
    console.log(await renderUsage(cmd))
  }
}

/**
 * An operation's contract as `--schema` prints it: its input's JSON Schema and how it runs.
 * @param op - The operation.
 * @returns An operation's contract as `--schema` prints it.
 */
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
