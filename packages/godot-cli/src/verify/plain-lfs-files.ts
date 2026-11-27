import { checkoutReadEnv } from './checkout-read-env.ts'
import { lfsProcess } from './lfs-process.ts'
import { stagedGit } from './staged-git.ts'

const fix = 'Check the checkout’s attributes and config with git check-attr, then commit again.'
const conversions = ['filter', 'text', 'eol', 'ident', 'working-tree-encoding'] as const
type Conversion = (typeof conversions)[number]
const autocrlfOff = new Set(['', 'false', 'no', 'off', '0'])

/** Whether a path's attributes leave its checkout file exactly what Git LFS smudged. */
function plain(values: ReadonlyMap<Conversion, string>, autocrlf: boolean): boolean {
  const text = values.get('text')
  return (
    values.get('filter') === 'lfs' &&
    (text === 'unset' || (text === 'unspecified' && !autocrlf)) &&
    values.get('eol') === 'unspecified' &&
    ['unspecified', 'unset'].includes(values.get('ident') ?? '') &&
    values.get('working-tree-encoding') === 'unspecified'
  )
}

/** Each path's conversion attributes from a `check-attr -z` listing. */
function attributes(listing: string): ReadonlyMap<string, ReadonlyMap<Conversion, string>> {
  const fields = listing.split('\0')
  const byPath = new Map<string, Map<Conversion, string>>()
  for (let at = 0; at + 2 < fields.length; at += 3) {
    const [path = '', name = '', value = ''] = fields.slice(at, at + 3)
    const attribute = conversions.find((conversion) => conversion === name)
    if (attribute === undefined) continue
    const values = byPath.get(path) ?? new Map<Conversion, string>()
    byPath.set(path, values.set(attribute, value))
  }
  return byPath
}

/**
 * The paths whose checkout file is its LFS object's bytes when git holds it unchanged: the
 * checkout's own attributes give each to Git LFS with no text, eol, ident or encoding conversion,
 * and its config runs the same LFS filter as the snapshot with no line-ending conversion. Git is
 * only read.
 *
 * @param index - The hook's index, else the checkout's own.
 */
export function plainLfsFiles(
  source: string,
  index: string | undefined,
  paths: readonly string[],
): ReadonlySet<string> {
  if (paths.length === 0) return new Set()
  const env = checkoutReadEnv(index)
  const config = (key: string) =>
    stagedGit(source, ['config', '--default', '', '--get', key], fix, { env })
  if (config('filter.lfs.process') !== lfsProcess) return new Set()
  const autocrlf = !autocrlfOff.has(config('core.autocrlf').toLowerCase())
  const listing = stagedGit(source, ['check-attr', '-z', '--stdin', ...conversions], fix, {
    env,
    input: paths.map((path) => `${path}\0`).join(''),
    raw: true,
  })
  const byPath = attributes(listing)
  return new Set(paths.filter((path) => plain(byPath.get(path) ?? new Map(), autocrlf)))
}
