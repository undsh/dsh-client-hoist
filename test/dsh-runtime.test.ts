import type { WebBootGraph } from '@deepseek-ai/dsh-client-modules'
import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { createContext, runInContext } from 'node:vm'
import { bootInjections } from '@deepseek-ai/dsh-client-modules'
import { describe, expect, it } from 'vitest'
import { HOIST_DATA_GLOBAL } from '../src/config/constants'
import { HOIST_PATCHER_SCRIPT } from '../src/utils/inject'

const requireModule = createRequire(import.meta.url)
const DSH_CLIENT_MODULES_ID = '@deepseek-ai/dsh-client-modules'
const CLIENT_RUNTIME_PATH = requireModule.resolve(`${DSH_CLIENT_MODULES_ID}/client`)

interface BundleRequire {
  (specifier: string): unknown
  async: (specifier: string, options?: unknown) => Promise<unknown>
  asset: (reference: string) => string
}

interface BundleRegistration {
  id: string
  factory: (require: BundleRequire) => unknown
}

interface ClientModuleSystem {
  import: (specifier: string) => Promise<unknown>
  dispose: () => Promise<void>
}

interface ClientModuleLoaderFacade {
  create: (options: { boot: WebBootGraph, staticModules: BundleRegistration[] }) => ClientModuleSystem
  load: (registration: BundleRegistration) => void
}

interface FixturePluginExports {
  mitt: unknown
  hasAsync: boolean
  hasAsset: boolean
}

function pluginFactory(requireBundle: BundleRequire): FixturePluginExports {
  return {
    mitt: requireBundle('mitt'),
    hasAsync: typeof requireBundle.async === 'function',
    hasAsset: typeof requireBundle.asset === 'function',
  }
}

function scriptRows(rows: readonly IndexInjection[]): string[] {
  return rows.flatMap(row => row.kind === 'script' ? [row.text] : [])
}

describe('dSH 0.4 client module system integration', () => {
  it('remaps shared library imports through the real client runtime', async () => {
    const graph: WebBootGraph = {
      rev: 'graph-rev',
      release: { version: '0.4.0-rc.1' },
      entries: [
        {
          id: DSH_CLIENT_MODULES_ID,
          url: `plugins/${DSH_CLIENT_MODULES_ID}/client.js?rev=boot`,
          rev: 'boot',
          immediately: true,
        },
        { id: 'plugin-a', url: 'plugins/plugin-a/client.js?rev=rev-a', rev: 'rev-a' },
        { id: 'plugin-b', url: 'plugins/plugin-b/client.js?rev=rev-b', rev: 'rev-b' },
        { id: 'plugin-plain', url: 'plugins/plugin-plain/client.js?rev=rev-c', rev: 'rev-c' },
      ],
      batches: [
        {
          phase: 'bootstrap',
          url: `plugins/??${DSH_CLIENT_MODULES_ID}/client.js&rev=boot`,
          rev: 'boot',
          entries: [DSH_CLIENT_MODULES_ID],
        },
        {
          phase: 'application',
          url: 'plugins/??plugin-a/client.js,plugin-b/client.js,plugin-plain/client.js&rev=app',
          rev: 'app',
          entries: ['plugin-a', 'plugin-b', 'plugin-plain'],
        },
      ],
    }

    const sandbox: Record<string, unknown> = {}
    const context = createContext(sandbox)
    runInContext('globalThis.window = globalThis', context)
    sandbox[HOIST_DATA_GLOBAL] = {
      ownerMap: {
        'plugin-a': { mitt: 'mitt@3' },
        'plugin-b': { mitt: 'mitt@3' },
      },
      defaults: { mitt: 'mitt@3' },
    }
    runInContext(HOIST_PATCHER_SCRIPT, context)

    const bootScripts = scriptRows(bootInjections(graph))
    expect(bootScripts).toHaveLength(1)
    for (const text of bootScripts)
      runInContext(text, context)

    runInContext(readFileSync(CLIENT_RUNTIME_PATH, 'utf8'), context)
    const facade = runInContext('globalThis.__ModuleLoader__', context) as ClientModuleLoaderFacade
    const modules = facade.create({
      boot: graph,
      staticModules: ['plugin-a', 'plugin-b', 'plugin-plain']
        .map(id => ({ id, factory: pluginFactory })),
    })

    facade.load({
      id: 'mitt@3',
      factory: () => ({ shared: 'mitt@3' }),
    })

    try {
      const [alpha, beta, plain] = await Promise.all([
        modules.import('plugin-a'),
        modules.import('plugin-b'),
        modules.import('plugin-plain'),
      ]) as FixturePluginExports[]
      expect(alpha.mitt).toBe(beta.mitt)
      expect(alpha.mitt).toBe(plain.mitt)
      expect(alpha.mitt).toEqual({ shared: 'mitt@3' })
      expect(alpha.hasAsync).toBe(true)
      expect(alpha.hasAsset).toBe(true)
    }
    finally {
      await modules.dispose()
    }
  })
})
