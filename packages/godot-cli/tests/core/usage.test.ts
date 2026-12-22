// The help an agent pays for by the token: every word a command's fields say, and no padding.
import { expect, it } from 'vitest'

import { commandTree } from '../../src/core/command.ts'
import { renderUsage, usageWidth, type CommandUsage } from '../../src/core/usage.ts'
import { loadOperations } from '../../src/registry.ts'

await loadOperations()
await import('../../src/extensions/merge/index.ts')

const everyCommand = (command: CommandUsage): CommandUsage[] => [
  command,
  ...Object.values(command.subCommands).flatMap((child) => everyCommand(child)),
]
const commands = everyCommand(commandTree()).map((command) => ({
  command,
  name: command.meta.name,
}))

const words = (text: string): string => text.split(/\s+/u).filter(Boolean).join(' ')

it.each(commands)('$name --help has no line past the width and none padded', ({ command }) => {
  const lines = renderUsage(command).split('\n')
  // A single word longer than the width can't be broken, as it may be copied whole.
  expect(lines.filter((line) => line.length > usageWidth && /\S\s+\S/u.test(line))).toEqual([])
  expect(lines.filter((line) => line !== line.trimEnd())).toEqual([])
})

it.each(commands)('$name --help keeps every word of its descriptions', ({ command }) => {
  const help = words(renderUsage(command))
  const described = [
    command.meta.description,
    ...Object.values(command.args).map((arg) => arg.description ?? ''),
    ...Object.values(command.subCommands).map((child) => child.meta.description),
  ]
  for (const text of described) expect(help).toContain(words(text))
})
