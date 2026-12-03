import type { ClientDepsRow, DepRecord } from '../src/utils/registry'
import { describe, expect, it } from 'vitest'
import {
  buildHoistModel,
  clientFilePath,
  compareVersions,
  DEPS_FORMAT,
  isClientBundleFileName,
  moduleId,
  parseDepsManifest,
  versionParts,
} from '../src/utils/registry'

function row(id: string, rev: string, deps: Record<string, DepRecord>): ClientDepsRow {
  return { id, rev, deps: { format: DEPS_FORMAT, deps } }
}

function dep(version: string, file: string): DepRecord {
  const parts = versionParts(version)!
  return { version, major: parts.major, minor: parts.minor, file }
}

describe('compareVersions', () => {
  it('compares release numbers numerically instead of lexically', () => {
    expect(compareVersions('5.108.0', '5.107.9')).toBeGreaterThan(0)
    expect(compareVersions('10.0.0', '9.9.9')).toBeGreaterThan(0)
    expect(compareVersions('5.107.1', '5.107.1')).toBe(0)
  })

  it('orders prereleases below the matching release', () => {
    expect(compareVersions('5.0.0-beta.2', '5.0.0')).toBeLessThan(0)
    expect(compareVersions('5.0.0-beta.10', '5.0.0-beta.2')).toBeGreaterThan(0)
  })
})

describe('parseDepsManifest', () => {
  it('rejects a sibling file name the DSH chunk route would not serve', () => {
    expect(() => parseDepsManifest('a client.deps.json', {
      format: DEPS_FORMAT,
      deps: { mitt: { version: '3.0.1', major: 3, minor: 0, file: 'client.node.mitt.js' } },
    })).toThrow(/client\.<name>\.js/u)
    expect(() => parseDepsManifest('a client.deps.json', {
      format: DEPS_FORMAT,
      deps: { mitt: { version: '3.0.1', major: 3, minor: 0, file: 'mitt.js' } },
    })).toThrow(/client\.<name>\.js/u)
  })

  it('rejects an unsupported format version', () => {
    expect(() => parseDepsManifest('a client.deps.json', { format: 2, deps: {} })).toThrow(/format must be 1/u)
  })
})

describe('buildHoistModel', () => {
  it('chooses the highest version inside one package-name and major group', () => {
    const model = buildHoistModel([
      row('plugin-a', 'rev-a', { mitt: dep('3.0.0', 'client.mitt.3.0.0.aaaa1111.js') }),
      row('plugin-b', 'rev-b', { mitt: dep('3.0.1', 'client.mitt.3.0.1.bbbb2222.js') }),
    ])
    expect(model.groups).toEqual([{
      id: 'mitt@3',
      lib: 'mitt',
      major: 3,
      version: '3.0.1',
      owner: 'plugin-b',
      rev: 'rev-b',
      file: 'client.mitt.3.0.1.bbbb2222.js',
    }])
    expect(model.ownerMap).toEqual({ 'plugin-a': { mitt: 'mitt@3' }, 'plugin-b': { mitt: 'mitt@3' } })
    expect(model.defaults).toEqual({ mitt: 'mitt@3' })
  })

  it('keeps one copy per major and remaps each owner to the major it declared', () => {
    const model = buildHoistModel([
      row('plugin-a', 'rev-a', { mitt: dep('3.0.1', 'client.mitt.3.0.1.aaaa1111.js') }),
      row('plugin-c', 'rev-c', { mitt: dep('2.1.0', 'client.mitt.2.1.0.cccc3333.js') }),
    ])
    expect(model.groups.map(group => group.id)).toEqual(['mitt@2', 'mitt@3'])
    expect(model.ownerMap['plugin-a']).toEqual({ mitt: 'mitt@3' })
    expect(model.ownerMap['plugin-c']).toEqual({ mitt: 'mitt@2' })
    expect(model.defaults).toEqual({ mitt: 'mitt@3' })
  })

  it('falls back to the highest major for a plugin that declares nothing', () => {
    const model = buildHoistModel([
      row('plugin-a', 'rev-a', { mitt: dep('3.0.1', 'client.mitt.3.0.1.aaaa1111.js') }),
      row('plugin-b', 'rev-b', { mitt: dep('2.1.0', 'client.mitt.2.1.0.bbbb2222.js') }),
      row('plugin-plain', 'rev-c', {}),
    ])
    expect(model.ownerMap['plugin-plain']).toBeUndefined()
    expect(model.defaults).toEqual({ mitt: 'mitt@3' })
    expect(model.groups).toHaveLength(2)
  })

  it('keeps a package root and its subpaths in separate groups', () => {
    const model = buildHoistModel([
      row('plugin-a', 'rev-a', {
        'echarts': dep('5.5.0', 'client.echarts.5.5.0.aaaa1111.js'),
        'echarts/core': dep('5.5.0', 'client.echarts-core.5.5.0.aaaa1111.js'),
      }),
      row('plugin-b', 'rev-b', { 'echarts/core': dep('5.4.3', 'client.echarts-core.5.4.3.bbbb2222.js') }),
    ])
    expect(model.groups.map(group => group.id)).toEqual(['echarts/core@5', 'echarts@5'])
    expect(model.ownerMap['plugin-a']).toEqual({ 'echarts': 'echarts@5', 'echarts/core': 'echarts/core@5' })
    expect(model.groups.find(group => group.id === 'echarts/core@5')?.version).toBe('5.5.0')
    expect(model.defaults).toEqual({ 'echarts': 'echarts@5', 'echarts/core': 'echarts/core@5' })
  })

  it('produces no rows for a graph without manifest data', () => {
    expect(buildHoistModel([])).toEqual({ groups: [], ownerMap: {}, defaults: {} })
  })
})

describe('clientFilePath', () => {
  it('builds the sibling name the DSH chunk route accepts', () => {
    const file = clientFilePath('@tanstack/react-query', '5.107.1', '9f3c1a2b')
    expect(file).toBe('client.tanstack-react-query.5.107.1.9f3c1a2b.js')
    expect(isClientBundleFileName(file)).toBe(true)
  })

  it('strips build metadata so the chunk route still accepts the name', () => {
    expect(clientFilePath('mitt', '3.0.1+build.7', '9f3c1a2b')).toBe('client.mitt.3.0.1.9f3c1a2b.js')
  })

  it('keeps the module id stable per package and major', () => {
    expect(moduleId('@tanstack/react-query', 5)).toBe('@tanstack/react-query@5')
  })
})
