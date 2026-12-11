import { copyFileSync, existsSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'

import type { Context } from '../core/operations.ts'

const docCache = '.godot/editor/editor_script_doc_cache.res'

/**
 * Gives a worktree that has none the main checkout's script documentation cache, which an editor
 * writes as it quits: without one, the editor rebuilds every script's docs on a thread as it opens,
 * and a rescan then (the extensions_refresh every MCP server sends on connecting) crashes it.
 * @param ctx - The operation's context.
 */
export function seedDocCache(ctx: Context): void {
  const own = join(ctx.ws.root, docCache)
  const main = join(ctx.ws.mainRoot, docCache)
  if (!ctx.ws.isWorktree || existsSync(own) || !existsSync(main)) return
  mkdirSync(dirname(own), { recursive: true })
  copyFileSync(main, own)
}
