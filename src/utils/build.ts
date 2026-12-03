import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { dirname, join, relative } from 'node:path'
import { isPlatformModule } from '../config/constants'

export const SHARED_BUNDLE_FOOTER = 'return module.exports;}});'
export const DEPS_FILE = 'client.deps.json'

export function sharedBundleBanner(id: string): string {
  return `window.__ModuleLoader__.load({id:${JSON.stringify(id)},factory:(require)=>{var module={exports:{}};var exports=module.exports;`
}

export function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

interface PackageManifest {
  name?: unknown
  version?: unknown
  files?: unknown
  exports?: unknown
  dsh?: { client?: { share?: unknown, [key: string]: unknown } }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function readPackageJson(root: string): PackageManifest {
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  }
  catch (error) {
    throw new Error(`dsh-client-hoist: cannot read package.json under ${root}`, { cause: error })
  }
  if (!isRecord(raw))
    throw new Error(`dsh-client-hoist: package.json under ${root} is not an object`)
  return raw as PackageManifest
}

const SHARE_ENTRY = /^(?:@[^/\\\s]+\/)?[^/\\\s]+(?:\/[^/\\\s]+)*$/u

/** `echarts/core` resolves to the `echarts` package; a bare name resolves to itself. */
export function packageNameOf(specifier: string): string {
  const segments = specifier.split('/')
  return specifier.startsWith('@') ? segments.slice(0, 2).join('/') : segments[0]!
}

function assertShareEntry(subject: string, entry: string): void {
  const segments = entry.split('/')
  const malformed = !SHARE_ENTRY.test(entry)
    || (entry.startsWith('@') && segments.length < 2)
    || segments.includes('.')
    || segments.includes('..')
  if (malformed)
    throw new Error(`dsh-client-hoist: ${subject} dsh.client.share entry ${JSON.stringify(entry)} is not a package name or subpath`)
  if (isPlatformModule(packageNameOf(entry)))
    throw new Error(`dsh-client-hoist: ${subject} dsh.client.share must not list platform module ${JSON.stringify(entry)}; the base template already externalizes React and @deepseek-ai/*`)
}

export function readSharedLibraries(pkg: PackageManifest, subject: string): string[] {
  const share = isRecord(pkg.dsh) && isRecord(pkg.dsh.client) ? pkg.dsh.client.share : undefined
  if (share === undefined)
    return []
  if (!Array.isArray(share) || share.some(item => typeof item !== 'string' || item === ''))
    throw new Error(`dsh-client-hoist: ${subject} dsh.client.share must be a non-empty string array`)
  const libraries: string[] = []
  for (const lib of share) {
    assertShareEntry(subject, lib)
    if (!libraries.includes(lib))
      libraries.push(lib)
  }
  return libraries
}

export function clientExportDirectory(pkg: PackageManifest): string | undefined {
  const exportsField = pkg.exports
  if (!isRecord(exportsField))
    return undefined
  const client = exportsField['./client']
  if (typeof client !== 'string')
    return undefined
  const normalized = client.replace(/^\.\//u, '')
  const directory = dirname(normalized).replaceAll('\\', '/')
  return directory === '.' ? '' : directory
}

export function relativeOutDir(root: string, outDir: string): string {
  return relative(root, outDir).replaceAll('\\', '/')
}

export function publishEntryPath(dir: string): string {
  return dir === '' ? DEPS_FILE : `${dir}/${DEPS_FILE}`
}

function normalizeDirectoryPattern(pattern: string): string {
  return pattern
    .replace(/^\.\//u, '')
    .replace(/\/+$/u, '')
    .replace(/\/\*\*$/u, '')
    .replace(/\/\*$/u, '')
}

export function filesCoverOutput(files: readonly string[], dir: string): boolean {
  const target = dir === '' ? '' : dir
  return files.some((entry) => {
    const normalized = normalizeDirectoryPattern(entry)
    if (normalized === '.' || normalized === '')
      return true
    if (target === '')
      return normalized === ''
    return normalized === target || normalized === `${target}/**` || normalized.startsWith(`${target}/`)
  })
}

function isManifestOf(path: string, lib: string): boolean {
  try {
    const manifest = JSON.parse(readFileSync(path, 'utf8')) as { name?: unknown }
    return manifest.name === lib
  }
  catch {
    return false
  }
}

export function resolveInstalledPackage(root: string, lib: string): { version: string, path: string } {
  const req = createRequire(join(root, 'package.json'))
  try {
    const manifestPath = req.resolve(`${lib}/package.json`)
    if (isManifestOf(manifestPath, lib))
      return { version: readVersion(manifestPath, lib), path: manifestPath }
  }
  catch {}
  let entry: string | undefined
  try {
    entry = req.resolve(lib)
  }
  catch {
    entry = undefined
  }
  if (entry !== undefined) {
    let current = dirname(entry)
    for (let depth = 0; depth < 8; depth++) {
      const candidate = join(current, 'package.json')
      if (isManifestOf(candidate, lib))
        return { version: readVersion(candidate, lib), path: candidate }
      const parent = dirname(current)
      if (parent === current)
        break
      current = parent
    }
  }
  throw new Error(`dsh-client-hoist: cannot resolve installed package ${JSON.stringify(lib)} from ${root}; add it to dependencies first`)
}

function readVersion(path: string, lib: string): string {
  const manifest = JSON.parse(readFileSync(path, 'utf8')) as { version?: unknown }
  if (typeof manifest.version !== 'string' || manifest.version === '')
    throw new Error(`dsh-client-hoist: ${lib} ${path} has no version`)
  return manifest.version
}
