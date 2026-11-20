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

import { ToolError, requireSuccess, run } from 'dev-runtime'

import { dependencyVersion } from '../core/config.ts'
import { define, z, type Context } from '../core/operations.ts'
import { openEditors } from './editor.ts'
import { installMcpExtension } from './install-mcp-extension.ts'
import { extensionPath } from './mcp-extension.ts'

const server = '@npgamedev/godot-mcp-server'
const addon = 'addons/godot_mcp_toolkit'
// GODOT_DEV_MCP_RELEASES replaces GitHub's release downloads, as tests do with a local server.
const releases = () =>
  process.env['GODOT_DEV_MCP_RELEASES'] ??
  'https://github.com/NPGameDev/godot-mcp-toolkit/releases/download'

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

/** The version of the Godot MCP server godot-dev runs, whose add-on release a project needs. */
export function serverVersion(): string {
  const version = dependencyVersion(server)
  if (version === '') throw new ToolError('MCP_SERVER_INVALID', `${server} names no version.`)
  return version
}

/** The add-on version the project holds, from its plugin.cfg, or null without one. */
export function addonVersion(root: string): string | null {
  const cfg = join(root, addon, 'plugin.cfg')
  if (!existsSync(cfg)) return null
  return /^version\s*=\s*"([^"]*)"/mu.exec(readFileSync(cfg, 'utf8'))?.[1] ?? null
}

async function install(ctx: Context, version: string, replaceExtension: boolean): Promise<unknown> {
  const editors = [...new Set([ctx.ws.root, ctx.ws.mainRoot])].flatMap((root) =>
    openEditors({ ...ctx.ws, root }),
  )
  if (editors.length > 0)
    throw new ToolError(
      'EDITOR_BUSY',
      `Close the editor on ${ctx.ws.mainRoot} first: it runs the add-on this replaces.`,
      { pids: editors },
    )
  const previous = addonVersion(ctx.ws.root)
  mkdirSync(join(ctx.ws.root, '.tmp'), { recursive: true })
  const folder = mkdtempSync(join(ctx.ws.root, '.tmp/mcp-addon-'))
  try {
    replaceAddon(ctx.ws.root, await extractRelease(ctx, version, folder))
    const extension = await installMcpExtension(ctx.ws.root, {
      kind: 'addon',
      replace: replaceExtension,
    })
    const note = extension.flatMap((entry) => (entry.note === null ? [] : [entry.note])).join(' ')
    return {
      version,
      previous,
      addon,
      extension: extension.find(({ path }) => path === extensionPath),
      ...(note === '' ? {} : { note }),
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

define({
  name: 'mcp addon',
  description: `Install the Godot MCP add-on, addons/godot_mcp_toolkit/, from the release matching the MCP server godot-dev runs (or the version given), replacing any copy there but keeping its .import files, and godot-dev's toolkit extension, ${extensionPath}, if absent or a recognised older copy. Pass --replace-extension to overwrite a newer or edited copy. The editor's add-on and the server must be one release: run it after godot-dev's server is upgraded, which happens by rebuilding godot-dev. Refused while an editor has the main checkout open. Afterwards commit both add-on folders and reconnect the MCP server (/mcp).`,
  schema: z
    .object({
      version: z
        .string()
        .regex(/^\d+\.\d+\.\d+$/u)
        .optional()
        .describe(
          "The release, such as 1.1.2, as listed at github.com/NPGameDev/godot-mcp-toolkit/releases; by default the server's.",
        ),
      replaceExtension: z
        .boolean()
        .default(false)
        .describe('Overwrite a newer or edited copy of the godot-dev extension.'),
    })
    .strict(),
  positional: ['version'],
  job: true,
  exclusive: true,
  handler: (ctx, input) => install(ctx, input.version ?? serverVersion(), input.replaceExtension),
})
