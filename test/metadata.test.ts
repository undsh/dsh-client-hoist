import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'

const root = fileURLToPath(new URL('..', import.meta.url))

interface LocaleFile {
  meta?: { title?: unknown, description?: unknown }
}

function readJson<T>(path: string): T {
  return JSON.parse(readFileSync(path, 'utf8')) as T
}

describe('plugin display metadata', () => {
  it('declares the manifest icon DSH reads as a data URL', () => {
    const pkg = readJson<{ icon?: unknown, files?: unknown }>(`${root}package.json`)
    expect(pkg.icon).toBe('./icon.svg')
    const icon = readFileSync(`${root}icon.svg`, 'utf8')
    expect(icon.startsWith('<svg')).toBe(true)
    expect(icon).toContain('width="36"')
    expect(icon).toContain('height="36"')
    expect(icon).toContain('viewBox="0 0 36 36"')
    expect(Array.isArray(pkg.files) && pkg.files).toContain('icon.svg')
  })

  it('exports the locale files the plugin page reads', () => {
    const pkg = readJson<{ exports?: Record<string, unknown>, files?: unknown }>(`${root}package.json`)
    expect(pkg.exports?.['./locale/*.json']).toBe('./locale/*.json')
    expect(Array.isArray(pkg.files) && pkg.files).toContain('locale/*.json')
  })

  it('carries a non-empty title and description for every shipped language', () => {
    for (const language of ['en', 'zh']) {
      const locale = readJson<LocaleFile>(`${root}locale/${language}.json`)
      expect(typeof locale.meta?.title).toBe('string')
      expect(typeof locale.meta?.description).toBe('string')
      expect((locale.meta?.title as string).trim()).not.toBe('')
      expect((locale.meta?.description as string).trim()).not.toBe('')
    }
  })

  it('stays a web client plugin so its metadata row can appear', () => {
    const pkg = readJson<{ dsh?: { client?: { platform?: unknown } } }>(`${root}package.json`)
    expect(pkg.dsh?.client?.platform).toBe('web')
  })
})
