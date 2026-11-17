import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs'
import { join } from 'node:path'

import { ToolError } from '../core/context.ts'
import { define, z, type Context } from '../core/operations.ts'
import { requireSuccess, run } from '../core/process.ts'
import { openEditors } from './editor.ts'

const server = '@npgamedev/godot-mcp-server'
const addon = 'addons/godot_mcp_toolkit'
// GODOT_DEV_MCP_RELEASES replaces GitHub's release downloads, as tests do with a local server.
const releases = () =>
  process.env['GODOT_DEV_MCP_RELEASES'] ??
  'https://github.com/NPGameDev/godot-mcp-toolkit/releases/download'

/** Each zod package bun.lock installs, as name@version: the Godot MCP server needs exactly one. */
export function zodCopies(lock: string): string[] {
  const packages = (Bun.JSONC.parse(lock) as { packages: Record<string, [string]> }).packages
  return Object.values(packages)
    .map(([spec]) => spec)
    .filter((spec) => spec.slice(0, spec.lastIndexOf('@')) === 'zod')
}

/** The release's zip, extracted into folder; fails before anything in the checkout changes. */
async function extractRelease(ctx: Context, version: string, folder: string): Promise<string> {
  const url = `${releases()}/v${version}/godot-mcp-toolkit-${version}.zip`
  const bytes = await fetch(url, { signal: ctx.signal })
    .then((response) => (response.ok ? response.arrayBuffer() : null))
    .catch(() => null)
  if (bytes === null) throw new ToolError('MCP_RELEASE_NOT_FOUND', `No release zip at ${url}.`)
  const zip = join(folder, 'release.zip')
  writeFileSync(zip, new Uint8Array(bytes))
  // Python's zipfile keeps every entry inside the folder it extracts to.
  const files = join(folder, 'files')
  requireSuccess(
    await run(['python3', '-I', '-m', 'zipfile', '-e', zip, files], {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
      timeoutMs: 60_000,
    }),
  )
  const copy = join(files, addon)
  if (!existsSync(join(copy, 'plugin.cfg')))
    throw new ToolError('MCP_RELEASE_INVALID', `The release zip at ${url} has no ${addon}/.`)
  return copy
}

/** Replaces the add-on with copy, keeping each .import file whose asset the copy still has. */
function replaceAddon(root: string, copy: string): void {
  const target = join(root, addon)
  const imports = existsSync(target)
    ? [...new Bun.Glob('**/*.import').scanSync({ cwd: target, dot: true })].map((path) => ({
        path,
        text: readFileSync(join(target, path)),
      }))
    : []
  rmSync(target, { recursive: true, force: true })
  cpSync(copy, target, { recursive: true })
  for (const kept of imports)
    if (existsSync(join(target, kept.path.slice(0, -'.import'.length))))
      writeFileSync(join(target, kept.path), kept.text)
}

/** Sets the checkout's zod, and the override every package's zod takes, to the server's. */
function pinServerZod(root: string): string {
  const pinned = JSON.parse(
    readFileSync(join(root, 'node_modules', server, 'package.json'), 'utf8'),
  ) as { dependencies?: Record<string, string> }
  const zod = pinned.dependencies?.['zod']
  if (zod === undefined) throw new ToolError('MCP_SERVER_INVALID', `${server} pins no zod.`)
  const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as {
    dependencies?: Record<string, string>
    overrides?: Record<string, string>
  }
  if (manifest.dependencies?.['zod'] !== undefined) manifest.dependencies['zod'] = zod
  manifest.overrides = { ...manifest.overrides, zod }
  writeFileSync(join(root, 'package.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  return zod
}

async function bun(ctx: Context, args: readonly string[]): Promise<void> {
  requireSuccess(
    await run(['bun', ...args], {
      cwd: ctx.ws.root,
      env: ctx.env,
      signal: ctx.signal,
      ...(ctx.job ? { log: ctx.job.log('bun') } : {}),
      timeoutMs: 300_000,
    }),
  )
}

async function upgrade(ctx: Context, version: string): Promise<unknown> {
  const editors = [...new Set([ctx.ws.root, ctx.ws.mainRoot])].flatMap((root) =>
    openEditors({ ...ctx.ws, root }),
  )
  if (editors.length > 0)
    throw new ToolError(
      'EDITOR_BUSY',
      `Close the editor on ${ctx.ws.mainRoot} first: it runs the add-on this replaces.`,
      { pids: editors },
    )
  mkdirSync(join(ctx.ws.root, '.tmp'), { recursive: true })
  const folder = mkdtempSync(join(ctx.ws.root, '.tmp/mcp-upgrade-'))
  try {
    const copy = await extractRelease(ctx, version, folder)
    await bun(ctx, ['add', '--exact', `${server}@${version}`])
    replaceAddon(ctx.ws.root, copy)
    const zod = pinServerZod(ctx.ws.root)
    await bun(ctx, ['install'])
    const copies = zodCopies(readFileSync(join(ctx.ws.root, 'bun.lock'), 'utf8'))
    if (copies.length !== 1)
      throw new ToolError(
        'DEPENDENCY_DUPLICATED',
        `bun.lock installs ${copies.join(', ')}: the Godot MCP server's tools/list fails unless every package shares one zod. Make each pin of zod in package.json ${zod}, then bun install.`,
        { copies },
      )
    return { version, zod, addon }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

define({
  name: 'mcp upgrade',
  description:
    "Upgrade the Godot MCP server and its add-on to one release: pin @npgamedev/godot-mcp-server at the version (bun add --exact), replace addons/godot_mcp_toolkit/ with the release zip's copy keeping its .import files, set package.json's zod and overrides.zod to the zod the server pins, and bun install; it fails when bun.lock then holds two copies of zod. Refused while an editor has the main checkout open. Afterwards run mcp catalog, commit, and reconnect the MCP server (/mcp).",
  schema: z
    .object({
      version: z
        .string()
        .regex(/^\d+\.\d+\.\d+$/u)
        .describe(
          'The release, such as 1.1.2, as listed at github.com/NPGameDev/godot-mcp-toolkit/releases.',
        ),
    })
    .strict(),
  positional: ['version'],
  job: true,
  exclusive: true,
  dev: true,
  handler: (ctx, input) => upgrade(ctx, input.version),
})
