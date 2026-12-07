import type { Workspace } from '@benfeather-skills/engine-runtime'

import type { Command } from './args.ts'
import type { Session } from './execute.ts'
import { stopGui } from './gui-process.ts'
import { launchGui } from './gui.ts'

/** A `gui` command line, parsed: `gui` or `gui stop`. */
export type GuiCommand = Extract<Command, { kind: 'gui' | `gui ${string}` }>

/**
 * A `gui` command's data, run in `ws`, waiting `timeoutS` for the add-on.
 * @param command - The gui command.
 * @param timeoutS - How long to wait for the add-on to answer.
 * @param session - The caller's folder, environment and Blender.
 * @param ws - The checkout the GUI session runs in.
 * @returns The command's data.
 */
export function dispatchGui(
  command: GuiCommand,
  timeoutS: number,
  session: Readonly<Session>,
  ws: Workspace,
): Promise<unknown> {
  if (command.kind === 'gui stop') return stopGui(session, command.port)
  const file = command.file === undefined ? {} : { file: command.file }
  return launchGui(session, ws, { port: command.port, timeoutS, ...file })
}
