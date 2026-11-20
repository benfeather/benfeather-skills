import { headerField } from '../tscn/header-field.ts'
import type { Header } from '../tscn/headers.ts'
import type { SceneLookup } from './scene-lookup.ts'

/** The file an ext_resource names, by its uid first, from the scene file that declares it. */
export function resourceFile(
  lookup: Pick<SceneLookup, 'resolve'>,
  from: string,
  tag: Header | undefined,
): string | null {
  return tag === undefined
    ? null
    : lookup.resolve(from, headerField(tag, 'path') ?? '', headerField(tag, 'uid'))
}
