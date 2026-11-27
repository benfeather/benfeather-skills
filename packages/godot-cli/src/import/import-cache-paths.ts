import { fileIndexPath } from './state.ts'

/**
 * The parts of a checkout's import cache another checkout can reuse: the folder of imported
 * artifacts, and the file index, class cache and uid cache files beside it.
 */
export const importCachePaths: Readonly<{ directory: string; files: readonly string[] }> = {
  directory: '.godot/imported',
  files: [fileIndexPath, '.godot/global_script_class_cache.cfg', '.godot/uid_cache.bin'],
}
