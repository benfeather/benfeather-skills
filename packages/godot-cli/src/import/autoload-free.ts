import { readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'

import type { ImportMessage } from './log.ts'

// The [autoload] section of project.godot: its header, then each line up to the next section.
const autoloadSection = /^\[autoload\][^\n]*\n(?:(?!\[)[^\n]*(?:\n|$))*/mu

/**
 * Rewrites a private project's project.godot without its [autoload] section, so a Godot run there
 * starts none of the game's autoloads, and returns the autoloads' names.
 */
export function dropAutoloads(project: string): readonly string[] {
  const path = join(project, 'project.godot')
  const settings = readFileSync(path, 'utf8')
  const section = autoloadSection.exec(settings)?.[0]
  if (section === undefined) return []
  writeFileSync(path, settings.replace(section, ''))
  return [...section.matchAll(/^\s*([A-Za-z_]\w*)\s*=/gmu)].map(([, name]) => name ?? '')
}

/** The first of the autoloads a compile error reports undeclared, as a script naming one logs. */
export function namedAutoload(
  errors: readonly ImportMessage[],
  autoloads: readonly string[],
): string | undefined {
  return autoloads.find((name) =>
    errors.some(({ line }) => line.includes(`Identifier "${name}" not declared`)),
  )
}
