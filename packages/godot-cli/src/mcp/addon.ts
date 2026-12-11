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

import { ToolError, requireSuccess, run } from '@benfeather-skills/engine-runtime'

import { dependencyVersion } from '../core/config.ts'
import { editorPids } from '../core/editors.ts'
import { define, z, type Context } from '../core/operations.ts'
import { installMcpExtension } from '../mcp-extension/install-mcp-extension.ts'
import { extensionPath, toolkitAddon } from '../mcp-extension/mcp-extension.ts'
import { setupExtension, type ExtensionSetup } from '../setup/setup-extension.ts'

const server = '@npgamedev/godot-mcp-server'
/**
 * Where the add-on's release zips are downloaded from: GitHub, or GODOT_CLI_MCP_RELEASES, as tests
 * give a local server.
 * @param env - The environment it runs under.
 * @returns Where the add-on's release zips are downloaded from.
 */
export const releaseBase = (env: Readonly<Record<string, string | undefined>>): string =>
  env['GODOT_CLI_MCP_RELEASES'] ??
  'https://github.com/NPGameDev/godot-mcp-toolkit/releases/download'

/**
 * The release's zip, extracted into folder; fails before anything in the checkout changes.
 * @param ctx - The operation's context.
 * @param version - The version.
 * @param folder - The folder.
 * @returns The release's zip, extracted into folder.
 */
async function extractRelease(ctx: Context, version: string, folder: string): Promise<string> {
  const url = `${releaseBase(ctx.env)}/v${version}/godot-mcp-toolkit-${version}.zip`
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
  const copy = join(files, toolkitAddon)
  if (!existsSync(join(copy, 'plugin.cfg')))
    throw new ToolError('MCP_RELEASE_INVALID', `The release zip at ${url} has no ${toolkitAddon}/.`)
  return copy
}

/**
 * Replaces the add-on with copy, keeping each .import file whose asset the copy still has.
 * @param root - The root folder.
 * @param copy - The copy.
 */
function replaceAddon(root: string, copy: string): void {
  const target = join(root, toolkitAddon)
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

/**
 * The version of the Godot MCP server godot-cli runs, whose add-on release a project needs.
 * @returns The version of the Godot MCP server godot-cli runs, whose add-on release a project
 *   needs.
 */
export function serverVersion(): string {
  return dependencyVersion(server)
}

/**
 * The add-on version the project holds, from its plugin.cfg, or null without one.
 * @param root - The root folder.
 * @returns The add-on version the project holds, from its plugin.cfg, or null without one.
 */
export function addonVersion(root: string): string | null {
  const cfg = join(root, toolkitAddon, 'plugin.cfg')
  if (!existsSync(cfg)) return null
  return /^version\s*=\s*"([^"]*)"/mu.exec(readFileSync(cfg, 'utf8'))?.[1] ?? null
}

async function install(ctx: Context, version: string, replaceExtension: boolean): Promise<unknown> {
  const editors = [...new Set([ctx.ws.root, ctx.ws.mainRoot])].flatMap((root) =>
    editorPids({ ...ctx.ws, root }),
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
    const extension = await installMcpExtension(ctx.ws.root, { replace: replaceExtension })
    const note = extension.flatMap((entry) => (entry.note === null ? [] : [entry.note])).join(' ')
    return {
      version,
      previous,
      addon: toolkitAddon,
      extension,
      ...(note === '' ? {} : { note }),
    }
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/**
 * The extension alone, for a checkout whose toolkit add-on is current: no release download, and no
 * refusal of an open editor, whose bridge reloads the extension (extensions_refresh) on
 * connecting.
 * @param ctx - The operation's context.
 * @param version - The version.
 * @param replace - Whether replace.
 * @returns The extension alone, for a checkout whose toolkit add-on is current.
 */
function installExtensionOnly(
  ctx: Context,
  version: string | undefined,
  replace: boolean,
): Promise<ExtensionSetup> {
  if (version !== undefined)
    throw new ToolError(
      'INVALID_ARGUMENT',
      `--extension-only installs godot-cli's own extension, which has no release version; drop ${version}, or drop --extension-only to install that add-on release.`,
    )
  return setupExtension(ctx.ws, { replace })
}

define({
  name: 'mcp addon',
  description: `Install the Godot MCP add-on, addons/godot_mcp_toolkit/, from the release matching the MCP server godot-cli runs (or the version given), replacing any copy there but keeping its .import files, and godot-cli's toolkit extension, ${extensionPath}, if absent or a recognised older copy. Pass --replace-extension to overwrite a newer or edited copy. Pass --extension-only to install or update the extension alone, without the add-on release, its download or setup's LFS pull and import, with an editor open too (its next bridge reloads it); it answers as setup's extension step does (installed, notes, health with the next step, such as gitignoring the folder). The editor's add-on and the server must be one release: run it after godot-cli's server is upgraded, which happens by rebuilding godot-cli. Without --extension-only it is refused while an editor has the main checkout open. Afterwards commit addons/godot_mcp_toolkit/ (the extension stays gitignored) and reconnect the MCP server (/mcp).`,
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
        .describe('Overwrite a newer or edited copy of the godot-cli extension.'),
      extensionOnly: z
        .boolean()
        .default(false)
        .describe(
          "Install or update godot-cli's extension alone, leaving the add-on as it is; takes no version.",
        ),
    })
    .strict(),
  positional: ['version'],
  job: true,
  exclusive: true,
  handler: (ctx, input) =>
    input.extensionOnly
      ? installExtensionOnly(ctx, input.version, input.replaceExtension)
      : install(ctx, input.version ?? serverVersion(), input.replaceExtension),
})
