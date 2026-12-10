// The OS as a test stands it in: process.platform, set for the length of one look, so a module's
// arms for another OS run on this one.

/**
 * What `look` returns with process.platform set to `platform`, restored after.
 *
 * @param platform - The platform.
 * @param look - The look.
 * @returns What it returns.
 */
export async function onPlatform<T>(
  platform: NodeJS.Platform,
  look: () => T | Promise<T>,
): Promise<T> {
  const real = Object.getOwnPropertyDescriptor(process, 'platform')
  Object.defineProperty(process, 'platform', { value: platform, configurable: true })
  try {
    return await look()
  } finally {
    if (real !== undefined) Object.defineProperty(process, 'platform', real)
  }
}
