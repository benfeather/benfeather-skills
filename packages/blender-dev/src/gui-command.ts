import type { Workspace } from 'dev-runtime'

import type { Command } from './args.ts'
import type { Session } from './execute.ts'
import { stopGui } from './gui-process.ts'
import { guiSelftest } from './gui-selftest.ts'
import { launchGui } from './gui.ts'

/** A `gui` command line, parsed: `gui`, `gui stop` or `gui selftest`. */
export type GuiCommand = Extract<Command, { kind: 'gui' | `gui ${string}` }>

/** A `gui` command's data, run in `ws`, waiting `timeoutS` for the add-on. */
export function dispatchGui(
  command: GuiCommand,
  timeoutS: number,
  session: Readonly<Session>,
  ws: Workspace,
): Promise<unknown> {
  if (command.kind === 'gui stop') return stopGui(session, command.port)
  if (command.kind === 'gui selftest') return guiSelftest(session, ws, command.port, timeoutS)
  const file = command.file === undefined ? {} : { file: command.file }
  return launchGui(session, ws, { port: command.port, desktop: command.desktop, timeoutS, ...file })
}
