import { describe, expect, it } from 'vitest'
import { isPlatformModule } from '../src/config/constants'
import {
  clientExportDirectory,
  filesCoverOutput,
  packageNameOf,
  publishEntryPath,
  readSharedLibraries,
} from '../src/utils/build'

describe('readSharedLibraries', () => {
  it('returns the declared share list once, in declaration order', () => {
    const pkg = { dsh: { client: { share: ['mitt', 'date-fns', 'mitt'] } } }
    expect(readSharedLibraries(pkg, 'plugin')).toEqual(['mitt', 'date-fns'])
  })

  it('accepts package subpaths as their own share entries', () => {
    const pkg = { dsh: { client: { share: ['echarts/core', '@acme/charts/sub', 'echarts/core'] } } }
    expect(readSharedLibraries(pkg, 'plugin')).toEqual(['echarts/core', '@acme/charts/sub'])
  })

  it('rejects entries that do not name a package or subpath', () => {
    for (const entry of ['echarts/', '/echarts', '@acme', '@acme/', './echarts', 'echarts/../x', 'echarts//core', 'echarts\\core'])
      expect(() => readSharedLibraries({ dsh: { client: { share: [entry] } } }, 'plugin'), entry).toThrow(/package name or subpath/u)
  })

  it('treats a missing share list as nothing to hoist', () => {
    expect(readSharedLibraries({}, 'plugin')).toEqual([])
    expect(readSharedLibraries({ dsh: { client: { platform: 'web' } } }, 'plugin')).toEqual([])
  })

  it('rejects platform modules the template already externalizes', () => {
    expect(() => readSharedLibraries({ dsh: { client: { share: ['react'] } } }, 'plugin')).toThrow(/platform module/u)
    expect(() => readSharedLibraries({ dsh: { client: { share: ['react-dom/client'] } } }, 'plugin')).toThrow(/platform module/u)
    expect(() => readSharedLibraries({ dsh: { client: { share: ['@deepseek-ai/dsh-client-store'] } } }, 'plugin')).toThrow(/platform module/u)
  })

  it('rejects a share list that is not an array of non-empty strings', () => {
    expect(() => readSharedLibraries({ dsh: { client: { share: ['mitt', ''] } } }, 'plugin')).toThrow(/string array/u)
  })
})

describe('packageNameOf', () => {
  it('maps a subpath back to the package that owns it', () => {
    expect(packageNameOf('mitt')).toBe('mitt')
    expect(packageNameOf('echarts/core')).toBe('echarts')
    expect(packageNameOf('@acme/charts')).toBe('@acme/charts')
    expect(packageNameOf('@acme/charts/sub')).toBe('@acme/charts')
  })
})

describe('isPlatformModule', () => {
  it('covers the React baseline and the deepseek-ai scope', () => {
    expect(isPlatformModule('react')).toBe(true)
    expect(isPlatformModule('react-dom/client')).toBe(true)
    expect(isPlatformModule('@deepseek-ai/dsh-client-modules')).toBe(true)
    expect(isPlatformModule('mitt')).toBe(false)
  })
})

describe('filesCoverOutput', () => {
  it('accepts every form that publishes the output directory', () => {
    expect(filesCoverOutput(['dist'], 'dist')).toBe(true)
    expect(filesCoverOutput(['./dist'], 'dist')).toBe(true)
    expect(filesCoverOutput(['dist/'], 'dist')).toBe(true)
    expect(filesCoverOutput(['dist/**'], 'dist')).toBe(true)
    expect(filesCoverOutput(['dist/*'], 'dist')).toBe(true)
    expect(filesCoverOutput(['.'], 'dist')).toBe(true)
  })

  it('rejects a files list that would drop the emitted client.deps.json', () => {
    expect(filesCoverOutput(['lib'], 'dist')).toBe(false)
    expect(filesCoverOutput([], 'dist')).toBe(false)
    expect(filesCoverOutput(['dist-lib'], 'dist')).toBe(false)
  })
})

describe('package layout', () => {
  it('derives the client directory from the published export', () => {
    expect(clientExportDirectory({ exports: { './client': './dist/client.cjs' } })).toBe('dist')
    expect(clientExportDirectory({ exports: { './client': './client.js' } })).toBe('')
    expect(clientExportDirectory({ exports: { '.': './dist/index.js' } })).toBeUndefined()
  })

  it('names the published client.deps.json entry next to client.js', () => {
    expect(publishEntryPath('dist')).toBe('dist/client.deps.json')
    expect(publishEntryPath('')).toBe('client.deps.json')
  })
})
