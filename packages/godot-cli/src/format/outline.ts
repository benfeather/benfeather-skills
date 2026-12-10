import { readFileSync } from 'node:fs'
import { extname } from 'node:path'

import { ToolError } from '@benfeather-skills/engine-runtime'
import { z } from 'zod'

import { localPath } from '../core/context.ts'
import { define } from '../core/operations.ts'

// Each kind of file keeps the lines a reader navigates by; unknown kinds have no outline.
const outlinePatterns: Record<string, RegExp> = {
  gd: /^(?:class_name|extends|signal|enum|const|static var|@export\w*|var|@onready|func|static func|class) /u,
  tscn: /^\[node /u,
  scn: /^\[node /u,
  md: /^#{1,4} /u,
  ts: /^export (?:async )?(?:function|class|interface|type|const) /u,
}

define({
  name: 'outline',
  description:
    "List a script's declarations, a scene's nodes or a document's headings with line numbers. Read a big file's outline first, then only the lines you need.",
  schema: z
    .object({
      files: z
        .array(z.string())
        .min(1)
        .describe(
          'Paths of .gd, .tscn, .scn, .md or .ts files, relative to the project root; other kinds fail.',
        ),
    })
    .strict(),
  positional: ['files'],
  handler: (ctx, input) =>
    input.files.map((path) => {
      const pattern = outlinePatterns[extname(path).slice(1)]
      if (!pattern) throw new ToolError('UNSUPPORTED_FILE', `No outline for ${path}.`)
      const all = readFileSync(localPath(ctx.ws, path, true), 'utf8').split('\n')
      return {
        path,
        length: all.length,
        lines: all.flatMap((text, index) =>
          pattern.test(text) ? [{ line: index + 1, text }] : [],
        ),
      }
    }),
  text: (data) =>
    (data as { path: string; length: number; lines: { line: number; text: string }[] }[])
      .map(
        (file) =>
          `== ${file.path} (${file.length} lines)\n${file.lines.map((l) => `${l.line}:${l.text}`).join('\n')}`,
      )
      .join('\n'),
})
