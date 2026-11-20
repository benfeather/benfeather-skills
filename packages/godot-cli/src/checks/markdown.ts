import type { Root } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

const parser = unified().use(remarkParse).use(remarkGfm)
export function markdown(text: string): Root {
  return parser.parse(text)
}

export function walk(
  node: unknown,
  visitor: (node: Readonly<Record<string, unknown>>) => void,
): void {
  if (node === null || typeof node !== 'object') return
  const entry = node as Record<string, unknown>
  visitor(entry)
  if (Array.isArray(entry['children'])) for (const child of entry['children']) walk(child, visitor)
}
