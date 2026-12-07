// The one build both sides of child-process coverage share: the child runs a source file as this
// build's code, and the coverage provider maps the child's offsets back through this build's map.
import { pathToFileURL } from 'node:url'

/** A source file as the child ran it, with the source map back to the original. */
export interface CoverageBuild {
  readonly code: string
  readonly map: SourceMap
}

/** A version 3 source map, in the shape Vite's transform results carry. */
export interface SourceMap {
  file: string
  mappings: string
  names: string[]
  sources: string[]
  sourcesContent: string[]
  version: number
  toString: () => string
  toUrl: () => string
}

const external: Bun.BunPlugin = {
  name: 'every-import-external',
  setup(build) {
    build.onResolve({ filter: /.*/u }, (args) =>
      args.importer === '' ? undefined : { path: args.path, external: true },
    )
  },
}

/**
 * Builds one TypeScript file on its own, every import left as written. The output opens with
 * `// @bun`, so Bun runs it without reprinting it, and a coverage offset is an offset into `code`.
 * @param path - The source file's absolute path.
 * @returns The built code and its source map, whose one source is `path`.
 */
export async function buildForCoverage(path: string): Promise<CoverageBuild> {
  const built = await Bun.build({
    entrypoints: [path],
    target: 'bun',
    format: 'esm',
    sourcemap: 'external',
    plugins: [external],
  })
  const script = built.outputs.find((output) => output.kind === 'entry-point')
  if (script?.sourcemap === undefined || script.sourcemap === null) {
    throw new Error(`coverage build of ${path} produced no script with a source map`)
  }
  // The build's second line names the file relative to the working folder, so the child and the
  // provider, in different folders, would count different offsets: the line is emptied to `//`,
  // which keeps the map's lines, and a comment has no mappings
  const code = (await script.text()).replace(/^(\/\/ @bun\n)\/\/ [^\n]*\n/u, '$1//\n')
  return { code, map: sourceMap(path, await script.sourcemap.json()) }
}

/**
 * Reads Bun's source map for one file, naming the file by its URL.
 * @param path - The source file's absolute path.
 * @param parsed - The source map Bun wrote, parsed.
 * @returns The map, with `path` its one source.
 */
export function sourceMap(path: string, parsed: unknown): SourceMap {
  const field = (name: string): unknown =>
    typeof parsed === 'object' && parsed !== null ? Reflect.get(parsed, name) : undefined
  const mappings = field('mappings')
  const names = field('names')
  const sourcesContent = field('sourcesContent')
  if (typeof mappings !== 'string' || !isStrings(names) || !isStrings(sourcesContent)) {
    throw new Error(`coverage build of ${path} produced a source map Bun's format does not match`)
  }
  const map = {
    file: path,
    mappings,
    names,
    sources: [pathToFileURL(path).href],
    sourcesContent,
    version: 3,
  }
  const text = JSON.stringify(map)
  return {
    ...map,
    toString: () => text,
    toUrl: () => `data:application/json;base64,${Buffer.from(text).toString('base64')}`,
  }
}

const isStrings = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item) => typeof item === 'string')
