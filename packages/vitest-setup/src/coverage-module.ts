// The coverage provider module the shared config names: Vitest's V8 module, whose provider is
// BunChildCoverageProvider. The test workers load it too, so the provider loads only on demand.
import v8 from '@vitest/coverage-v8'
import type { CoverageProviderModule } from 'vitest/node'

const module: CoverageProviderModule = {
  ...v8,
  /**
   * Makes the provider that maps Bun children's coverage.
   * @returns The provider for this run.
   */
  async getProvider() {
    const { BunChildCoverageProvider } = await import('./coverage-provider.ts')
    return new BunChildCoverageProvider()
  },
}

// oxlint-disable-next-line import/no-default-export -- Vitest loads a provider module by its default
export default module
