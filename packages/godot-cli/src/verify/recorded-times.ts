import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

import { fileIndexPath } from '../import/state.ts'

/**
 * The times Godot's file index in a project records, by path: each file's own and, for an imported
 * file, its `.import` file's. A `::res://<dir>/::<time>` line opens each folder; a file's line
 * holds its name, then its time and its `.import` file's in the fourth and fifth fields.
 * @param project - The project.
 * @returns The times Godot's file index in a project records, by path.
 */
export function recordedTimes(project: string): ReadonlyMap<string, number> {
  const times = new Map<string, number>()
  const index = join(project, fileIndexPath)
  if (!existsSync(index)) return times
  let dir = ''
  for (const line of readFileSync(index, 'utf8').split('\n')) {
    const fields = line.split('::')
    if (fields[0] === '' && fields[1]?.startsWith('res://') === true) {
      dir = fields[1].slice('res://'.length)
      continue
    }
    const [name, , , time, importTime] = fields
    if (name === undefined || name === '' || time === undefined || importTime === undefined)
      continue
    times.set(`${dir}${name}`, Number(time))
    times.set(`${dir}${name}.import`, Number(importTime))
  }
  return times
}
