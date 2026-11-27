import type { stagedExtensionScope } from './staged-extension-scope.ts'

/** Private registries for the snapshot roots whose extension modules are being loaded. */
export const stagedExtensionRegistry = new Map<
  string,
  NonNullable<ReturnType<typeof stagedExtensionScope.getStore>>
>()
