// The text route's edit: point an instanced node's ExtResource at another scene, reusing a matching
// declaration or adding one, and dropping the old declaration once nothing references it.

import { ToolError } from 'dev-runtime'

import { headerField } from '../tscn/header-field.ts'
import { tscnHeaders } from '../tscn/headers.ts'
import { instanceNode } from '../tscn/instance-node.ts'
import { isResource } from '../tscn/is-resource.ts'
import { nodeRelativePath } from '../tscn/node-relative-path.ts'
import { pathsUnder } from './paths-under.ts'
import { redeclare } from './redeclare.ts'
import { splice } from './splice.ts'
import { targetDeclaration } from './target-declaration.ts'

/** The edited text, the res:// path the node instanced, and the paths authored under the node. */
export type InstanceEdit = {
  readonly text: string
  readonly previous: string
  readonly paths: readonly string[]
}

function recountSteps(text: string): string {
  const all = tscnHeaders(text)
  const steps = all.find((header) => header.kind === 'gd_scene')?.fields.get('load_steps')
  const count = all.filter((header) => isResource(header) || header.kind === 'sub_resource').length
  return steps === undefined ? text : splice(text, steps, String(count + 1))
}

/**
 * Points the instanced node at `path` to the scene `target` (a res:// path, with its uid:// when it
 * has one), counting load_steps again.
 *
 * @throws ToolError NOT_FOUND or NOT_INSTANCE for a path that isn't an instanced node, and
 *   NOT_FOUND when the ext_resource it instances is missing.
 */
export function replaceInstanceText(
  text: string,
  path: string,
  target: string,
  uid: string | null,
): InstanceEdit {
  const wanted = nodeRelativePath(path)
  const all = tscnHeaders(text)
  const { reference, oldId } = instanceNode(all, wanted)
  const old = all.find((header) => isResource(header) && headerField(header, 'id') === oldId)
  if (old === undefined)
    throw new ToolError(
      'NOT_FOUND',
      'The scene has no ext_resource ' + oldId + ', which ' + wanted + ' instances.',
    )
  const { id: newId, line } = targetDeclaration(all, target, uid)
  const pointed = splice(text, reference, 'ExtResource(' + JSON.stringify(newId) + ')')
  return {
    text: recountSteps(redeclare(pointed, old, line)),
    previous: headerField(old, 'path') ?? '',
    paths: pathsUnder(all, wanted),
  }
}
