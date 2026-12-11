import { run } from '@benfeather-skills/engine-runtime'

// ImageMagick's -annotate has no default font on some machines ("unable to read font `(null)'"),
// so every captioned sheet names one: the dev shell's pin, else fontconfig's monospace face.
import type { Context } from '../core/operations.ts'
import { onPath } from '../core/on-path.ts'

/**
 * The font file sheets caption in: CONTACT_SHEET_FONT, else fontconfig's monospace match, else
 * null.
 * @param ctx - The operation's context.
 * @returns The font file sheets caption in.
 */
export async function sheetFont(
  ctx: Readonly<{ env: Context['env']; ws: Pick<Context['ws'], 'root'>; signal: AbortSignal }>,
): Promise<string | null> {
  const pinned = ctx.env['CONTACT_SHEET_FONT']
  if (pinned !== undefined && pinned !== '') return pinned
  if (onPath('fc-match', ctx.env) === null) return null
  const result = await run(['fc-match', '-f', '%{file}', 'monospace'], {
    cwd: ctx.ws.root,
    env: ctx.env,
    signal: ctx.signal,
    timeoutMs: 10000,
  })
  const file = result.output.trim()
  return result.exitCode === 0 && file !== '' ? file : null
}
