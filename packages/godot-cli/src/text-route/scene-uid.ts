import { headerField } from '../tscn/header-field.ts'
import { tscnHeaders } from '../tscn/headers.ts'

/**
 * The uid:// a scene declares: a text scene's gd_scene uid, else its .import's uid.
 *
 * @param text - The scene's text, or null when it isn't a text scene.
 * @param importText - The scene's .import file, or null when it has none.
 */
export function sceneUid(text: string | null, importText: string | null): string | null {
  const header =
    text === null ? undefined : tscnHeaders(text).find((tag) => tag.kind === 'gd_scene')
  const fromImport = /^uid="([^"]+)"/mu.exec(importText ?? '')?.[1]
  return headerField(header, 'uid') ?? fromImport ?? null
}
