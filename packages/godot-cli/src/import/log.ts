import { engineErrors } from '../core/engine-errors.ts'
import { isKnownError, type KnownErrors } from '../core/known-errors.ts'

/** One distinct engine error line an import logged, with what it names. */
export type ImportMessage = {
  /** The line, as Godot printed it. */
  readonly line: string
  /** How many times Godot printed it. */
  readonly count: number
  /** The res:// files the line and its `at:` line name. */
  readonly files: readonly string[]
  /**
   * The sources Godot was reimporting when it printed the line, by file name as its progress shows
   * them.
   */
  readonly importing: readonly string[]
}

/** The engine errors of one import's output, split by whether they fail the import. */
export type ImportLog = {
  /** Lines that fail the import: script and shader errors, failed loads and imports, leaks at exit. */
  readonly errors: readonly ImportMessage[]
  /**
   * Errors the project knows about (engine.knownErrors), and errors about a model's own
   * dependencies, printed while the model reimports, which Godot imports the model without.
   */
  readonly warnings: readonly ImportMessage[]
  /** The source Godot was reimporting when its output ended, when it ended in the middle of it. */
  readonly unfinished: string | undefined
}

// The engine errors Godot 4 logs while importing a model (FBX, glTF) whose own dependencies are
// absent: a material texture missing beside a pack model (its path often left empty), and a mesh node with
// no surfaces. The importer carries on and writes the scene, so these warn while a model reimports;
// anywhere else, and every other engine error, fails.
const dependencyErrors: readonly RegExp[] = [
  /^ERROR: Resource file not found: res:\/\/.* \(expected type: Texture2D\)$/u,
  /^ERROR: Condition "surfaces\.is_empty\(\)" is true\. Returning: Ref<ArrayMesh>\(\)$/u,
  /^ERROR: Condition "mesh->get_mesh\(\)->get_mesh\(\)\.is_null\(\)" is true\. Continuing\.$/u,
]
const model = /\.(?:fbx|gltf|glb|blend|obj|dae)$/iu
const failedOpen = /^ERROR: Can't open file from path '(.+)'\.$/iu
const imageExtension = /.+\.(?:png|jpe?g|tga|bmp|webp|exr|hdr|dds|ktx2?|svg)$/iu
const skippedImage =
  /^WARNING: (?:FBX: Image index '\d+' couldn't be loaded from path|glTF: Image index '\d+' couldn't be loaded as a buffer of MIME type '[^']*' from URI): (.+) because there was no data to load\. Skipping it\.$/u

/** An engine error where an import printed it. */
type LoggedError = Readonly<{
  line: string
  /** The source Godot was reimporting. */
  importing: string | undefined
  /** The line after it and its `at:` line. */
  following: string
}>

/**
 * Whether an error only warns: one the project knows about, or a model-dependency error printed
 * while a model source reimports.
 * @param error - The error.
 * @param known - The errors the project knows about (engine.knownErrors).
 * @returns Whether the error only warns.
 */
function onlyWarns(error: LoggedError, known: KnownErrors): boolean {
  const { line, importing, following } = error
  if (isKnownError(line, known)) return true
  if (importing === undefined || !model.test(importing)) return false
  if (dependencyErrors.some((pattern) => pattern.test(line))) return true

  // Godot identifies the failed open as a texture even when its path has no known image extension.
  const path = failedOpen.exec(line)?.[1]
  return (
    path !== undefined && (imageExtension.test(path) || skippedImage.exec(following)?.[1] === path)
  )
}

const colour = new RegExp(`${String.fromCodePoint(27)}\\[[\\d;]*m`, 'gu')
const reimporting = /^\[\s*\d+% \] reimport \| (.+)$/u
const reimported = /^\[ DONE \] reimport\b/u
const location = /^\s+at: /u
const resPath =
  /'(res:\/\/[^']+)'|"(res:\/\/[^"]+)"|\((res:\/\/[^)]+)\)|(res:\/\/[^\s'"()]*[^\s'"().,])/gu

type Draft = { line: string; count: number; files: Set<string>; importing: Set<string> }

/**
 * The res:// paths a line names, quoted, in parentheses or bare.
 * @param line - The line.
 * @returns The res:// paths a line names, quoted, in parentheses or bare.
 */
function namedFiles(line: string): string[] {
  return [...line.matchAll(resPath)].flatMap((match) => match.slice(1).filter(Boolean))
}

function record(
  drafts: Map<string, Draft>,
  line: string,
  files: readonly string[],
  importing?: string,
): void {
  const draft = drafts.get(line) ?? { line, count: 0, files: new Set(), importing: new Set() }
  draft.count += 1
  for (const file of files) draft.files.add(file)
  if (importing !== undefined) draft.importing.add(importing)
  drafts.set(line, draft)
}

function messages(drafts: ReadonlyMap<string, Draft>): ImportMessage[] {
  return [...drafts.values()].map((draft) => ({
    line: draft.line,
    count: draft.count,
    files: [...draft.files],
    importing: [...draft.importing],
  }))
}

/**
 * Reads a headless import's output for engine errors (engineErrors), each deduplicated with its
 * count, the files it and its `at:` line name and the source being reimported when it printed.
 *
 * @param output - Godot's output, colour codes and all.
 * @param known - The errors that only warn (engine.knownErrors).
 * @returns The errors that fail the import, the known and model-dependency errors that only warn,
 *   and the source it ended in the middle of.
 */
export function readImportLog(output: string, known: KnownErrors): ImportLog {
  const lines = output
    .replaceAll(colour, '')
    .split('\n')
    .map((line) => line.trimEnd())
  const errors = new Map<string, Draft>()
  const warnings = new Map<string, Draft>()
  let importing: string | undefined
  for (const [index, line] of lines.entries()) {
    importing = reimported.test(line) ? undefined : (reimporting.exec(line)?.[1] ?? importing)
    if (!engineErrors.test(line)) continue
    const next = lines[index + 1] ?? ''
    const { locationFiles, following } = location.test(next)
      ? { locationFiles: namedFiles(next), following: lines[index + 2] ?? '' }
      : { locationFiles: [], following: next }
    const into = onlyWarns({ line, importing, following }, known) ? warnings : errors
    record(into, line, [...namedFiles(line), ...locationFiles], importing)
  }
  return { errors: messages(errors), warnings: messages(warnings), unfinished: importing }
}

// How many messages a sentence spells out.
const messagesInSentence = 3

/**
 * The first few messages as one fragment of a sentence: each line, with the files it names.
 *
 * @param list - The messages, most telling first.
 * @returns Text such as `SCRIPT ERROR: Parse Error: x (res://a.gd:5); and 2 more`.
 */
export function describeImportMessages(list: readonly ImportMessage[]): string {
  const shown = list.slice(0, messagesInSentence).map((message) => {
    const named = [...message.files, ...message.importing.map((name) => `importing ${name}`)]
    return named.length === 0 ? message.line : `${message.line} (${named.join(', ')})`
  })
  const more = list.length - shown.length
  return [...shown, ...(more > 0 ? [`and ${more} more`] : [])].join('; ')
}
