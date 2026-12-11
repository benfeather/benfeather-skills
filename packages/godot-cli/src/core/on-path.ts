// Finding a program the way a run's environment would.

/**
 * Where `name` lies on `env`'s PATH (none without one), a relative name taken from `cwd`; null when
 * it isn't there.
 *
 * @param name - The program's name, or a path to it.
 * @param env - The environment whose PATH is searched.
 * @param cwd - The folder a relative path is taken from.
 * @returns The program's path, or null.
 */
export const onPath = (
  name: string,
  env: Readonly<Record<string, string | undefined>>,
  cwd = process.cwd(),
): string | null => Bun.which(name, { PATH: env['PATH'] ?? '', cwd })
