import type { IndexInjection } from '@deepseek-ai/dsh-host-webserver'
import type { HoistModel } from '../src/utils/registry'
import { runInNewContext } from 'node:vm'
import { describe, expect, it } from 'vitest'
import { HOIST_DATA_GLOBAL, HOIST_INSTALL_GLOBAL } from '../src/config/constants'
import { groupUrl, HOIST_PATCHER_SCRIPT, hoistInjections } from '../src/utils/inject'

const model: HoistModel = {
  groups: [
    { id: 'mitt@2', lib: 'mitt', major: 2, version: '2.1.0', owner: 'plugin-c', rev: 'rev-c', file: 'client.mitt.2.1.0.cccc3333.js' },
    { id: 'mitt@3', lib: 'mitt', major: 3, version: '3.0.1', owner: 'plugin-a', rev: 'rev-a', file: 'client.mitt.3.0.1.aaaa1111.js' },
  ],
  ownerMap: { 'plugin-a': { mitt: 'mitt@3' }, 'plugin-c': { mitt: 'mitt@2' } },
  defaults: { mitt: 'mitt@3' },
}

function kinds(rows: IndexInjection[]): string[] {
  return rows.map(row => row.kind)
}

describe('hoistInjections', () => {
  it('injects one revisioned file per group and the owner table before the shell boots', () => {
    const rows = hoistInjections(model)
    expect(rows.filter(row => row.kind === 'script-src')).toEqual([
      { kind: 'script-src', placement: 'head', src: 'plugins/plugin-c/client.mitt.2.1.0.cccc3333.js?rev=rev-c' },
      { kind: 'script-src', placement: 'head', src: 'plugins/plugin-a/client.mitt.3.0.1.aaaa1111.js?rev=rev-a' },
    ])
    expect(rows.filter(row => row.kind === 'global')).toEqual([{
      kind: 'global',
      name: HOIST_DATA_GLOBAL,
      value: { ownerMap: model.ownerMap, defaults: model.defaults },
    }])
  })

  it('installs the patcher before any copy script can request the loader facade', () => {
    const rows = hoistInjections(model)
    const patcher = rows.findIndex(row => row.kind === 'script')
    const copies = rows.findIndex(row => row.kind === 'script-src')
    expect(patcher).toBeGreaterThanOrEqual(0)
    expect(patcher).toBeLessThan(copies)
    expect(kinds(rows).filter(kind => kind === 'script-preload')).toHaveLength(2)
  })

  it('keeps the injected inline script from closing the document script element early', () => {
    expect(HOIST_PATCHER_SCRIPT).not.toContain('</script')
    for (const row of hoistInjections(model)) {
      if (row.kind === 'script')
        expect(row.text).not.toContain('</script')
    }
  })

  it('installs an idempotent makeRequire wrapper that keeps async and asset', () => {
    expect(HOIST_PATCHER_SCRIPT).toContain('makeRequire')
    expect(HOIST_PATCHER_SCRIPT).toContain('require.async = base.async')
    expect(HOIST_PATCHER_SCRIPT).toContain('require.asset = base.asset')
    expect(HOIST_PATCHER_SCRIPT).toContain('__dshClientHoist')
  })

  it('forwards every makeRequire argument the loaded host passes', () => {
    const context: Record<string, unknown> = { [HOIST_DATA_GLOBAL]: { ownerMap: {}, defaults: {} } }
    runInNewContext(HOIST_PATCHER_SCRIPT, context)
    const install = context[HOIST_INSTALL_GLOBAL] as (modules: unknown) => void
    const received: unknown[][] = []
    const modules = {
      makeRequire: (...args: unknown[]) => {
        received.push(args)
        return { async: () => undefined, asset: () => undefined }
      },
    }
    install(modules)
    const onEdgesChanged = (): void => undefined
    modules.makeRequire('plugin-a', new Set(['plugin-b']), onEdgesChanged)
    expect(received).toHaveLength(1)
    expect(received[0]?.[0]).toBe('plugin-a')
    expect(received[0]?.[2]).toBe(onEdgesChanged)
  })

  it('queues copy registrations when the loader facade is not installed yet', () => {
    expect(HOIST_PATCHER_SCRIPT).toContain('Object.defineProperty(globalThis, "__ModuleLoader__"')
    expect(HOIST_PATCHER_SCRIPT).toContain('pending.pendingQueue.push(registration)')
  })

  it('injects nothing when no plugin declares a shared library', () => {
    expect(hoistInjections({ groups: [], ownerMap: {}, defaults: {} })).toEqual([])
  })

  it('builds the same document-relative url the DSH chunk route serves', () => {
    expect(groupUrl(model.groups[0]!)).toBe('plugins/plugin-c/client.mitt.2.1.0.cccc3333.js?rev=rev-c')
  })
})
