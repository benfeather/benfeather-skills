import type { Nodes, Root } from 'mdast'
import remarkGfm from 'remark-gfm'
import remarkParse from 'remark-parse'
import { unified } from 'unified'

const parser = unified().use(remarkParse).use(remarkGfm)
/**
 * The Markdown text's syntax tree, GitHub's extensions included.
 * @param text - The text.
 * @returns The Markdown text's syntax tree, GitHub's extensions included.
 */
export function markdown(text: string): Root {
  return parser.parse(text)
}

/**
 * Visits the node and then each node under it, depth first, in document order.
 * @param node - The node.
 * @param visitor - The visitor.
 */
export function walk(node: Nodes, visitor: (node: Nodes) => void): void {
  visitor(node)
  if ('children' in node) for (const child of node.children) walk(child, visitor)
}
