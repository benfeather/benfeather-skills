// Godot's own command line, parsed once: every module that asks how a Godot run draws, what script
// it runs, which mode it starts or which project it opens reads this value, never the words.
import { dirname } from 'node:path'

/** The mode a Godot command line starts: the game or a script, the editor, an import or an export. */
export type GodotMode = 'run' | 'editor' | 'import' | 'export'

/** A Godot command line as its readers need it, and the words it keeps verbatim. */
export type GodotArgs = Readonly<{
  /** --headless among Godot's own arguments; one after Godot's -- is the script's. */
  headless: boolean
  /** The -s or --script path. */
  script?: string
  /** --check-only: Godot parses the script and exits, loading it itself. */
  checkOnly: boolean
  /** The mode it starts, and the flag that chose it (--editor, -e, --import, --export-release). */
  mode: Readonly<{ kind: 'run' } | { kind: Exclude<GodotMode, 'run'>; flag: string }>
  /** The project folder --path names, else a project.godot argument's folder. */
  project?: string
  /** The port --lsp-port gives the editor's language server. */
  lspPort?: number
  /** Godot's own arguments but --headless and the script, verbatim and in order. */
  own: readonly string[]
  /** The words after Godot's --, its script's or game's own, verbatim. */
  user: readonly string[]
}>

function modeOf(own: readonly string[]): GodotArgs['mode'] {
  const flag = own.find(
    (word) => ['--editor', '-e', '--import'].includes(word) || word.startsWith('--export'),
  )
  if (flag === undefined) return { kind: 'run' }
  if (flag === '--import') return { kind: 'import', flag }
  return { kind: flag.startsWith('--export') ? 'export' : 'editor', flag }
}

function projectOf(own: readonly string[]): string | undefined {
  const path = own[own.indexOf('--path') + 1]
  if (own.includes('--path') && path !== undefined) return path
  const file = own.find((word) => word.endsWith('project.godot'))
  return file === undefined ? undefined : dirname(file)
}

function lspPortOf(own: readonly string[]): number | undefined {
  const port = Number(own[own.indexOf('--lsp-port') + 1])
  return own.includes('--lsp-port') && Number.isInteger(port) && port > 0 ? port : undefined
}

/**
 * Parses a Godot command line, without its program name.
 *
 * @param words - Godot's arguments, its own then any after its --.
 * @returns What it asks of Godot, with the words no reader interprets kept verbatim.
 */
export function godotArgs(words: readonly string[]): GodotArgs {
  const separator = words.indexOf('--')
  const all = separator < 0 ? words : words.slice(0, separator)
  const at = all.findIndex((word) => word === '-s' || word === '--script')
  const script = at < 0 ? undefined : all[at + 1]
  const own = all.filter(
    (word, i) => word !== '--headless' && (script === undefined || (i !== at && i !== at + 1)),
  )
  const project = projectOf(own)
  const lspPort = lspPortOf(own)
  return {
    headless: all.includes('--headless'),
    ...(script === undefined ? {} : { script }),
    checkOnly: own.includes('--check-only'),
    mode: modeOf(own),
    ...(project === undefined ? {} : { project }),
    ...(lspPort === undefined ? {} : { lspPort }),
    own,
    user: separator < 0 ? [] : words.slice(separator + 1),
  }
}

/**
 * The words that give Godot `args`: --headless first when it is headless, its own words, its
 * script, then its -- and the user's words when there are any.
 *
 * @param args - A parsed command line, as godotArgs gives it or a reader changed it.
 * @returns Godot's arguments, without its program name.
 */
export function godotWords(args: GodotArgs): string[] {
  return [
    ...(args.headless ? ['--headless'] : []),
    ...args.own,
    ...(args.script === undefined ? [] : ['-s', args.script]),
    ...(args.user.length === 0 ? [] : ['--', ...args.user]),
  ]
}
