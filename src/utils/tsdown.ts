import type { ResolvedConfig, TsdownPlugin, UserConfig } from 'tsdown'
import type { DepRecord } from './registry'
import { createHash } from 'node:crypto'
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { Rolldown } from 'tsdown'
import { isPlatformModule, PLATFORM_MODULES } from '../config/constants'
import {
  clientExportDirectory,
  DEPS_FILE,
  escapeRegExp,
  filesCoverOutput,
  packageNameOf,
  publishEntryPath,
  readPackageJson,
  readSharedLibraries,
  relativeOutDir,
  resolveInstalledPackage,
  SHARED_BUNDLE_FOOTER,
  sharedBundleBanner,
} from './build'
import { clientFilePath, DEPS_FORMAT, versionParts } from './registry'

export interface DshClientHoistOptions {
  /**
   * Update the package.json "files" array so the emitted client.deps.json is published.
   * Set to false to fail the build instead of touching the working tree.
   * @default true
   */
  files?: boolean
}

interface HoistBuild {
  root: string
  outDir: string
  format: ResolvedConfig['format'] | undefined
  share: string[]
  emitted: boolean
}

type ExternalValue = UserConfig['external']
type ExternalPattern = string | RegExp

function sharedPatterns(share: readonly string[]): ExternalPattern[] {
  const packages = [...new Set(share.map(packageNameOf))]
  return [...PLATFORM_MODULES, ...packages.flatMap(pkg => [pkg, new RegExp(`^${escapeRegExp(pkg)}/`)])]
}

function matchesShared(id: string, share: readonly string[]): boolean {
  return isPlatformModule(id) || share.some(lib => packageNameOf(id) === packageNameOf(lib))
}

function mergeExternal(external: ExternalValue, share: readonly string[]): ExternalValue {
  if (typeof external === 'function')
    return (id: string, importer: string | undefined, isResolved: boolean) => matchesShared(id, share) ? true : external(id, importer, isResolved)
  if (external === undefined)
    return sharedPatterns(share)
  if (Array.isArray(external))
    return [...external, ...sharedPatterns(share)]
  return [external, ...sharedPatterns(share)]
}

function addExternal(config: UserConfig, share: readonly string[]): void {
  if (config.external !== undefined) {
    if (!Array.isArray(config.external))
      throw new Error('dsh-client-hoist: dsh.client.build external must be an array; move a function or single pattern to deps.neverBundle')
    config.external = mergeExternal(config.external, share)
    return
  }
  config.deps = { ...config.deps, neverBundle: mergeExternal(config.deps?.neverBundle, share) }
}

async function bundleSharedLibrary(root: string, lib: string, id: string): Promise<string> {
  const build = await Rolldown.rolldown({
    cwd: root,
    input: lib,
    platform: 'browser',
    external: (specifier: string) => isPlatformModule(specifier),
    transform: { define: { 'process.env.NODE_ENV': JSON.stringify('production') } },
  })
  try {
    const { output } = await build.generate({
      format: 'cjs',
      exports: 'auto',
      postBanner: sharedBundleBanner(id),
      postFooter: SHARED_BUNDLE_FOOTER,
    })
    const chunk = output.find(item => item.type === 'chunk')
    if (chunk === undefined)
      throw new Error(`dsh-client-hoist: bundling ${lib} produced no code chunk`)
    return chunk.code
  }
  finally {
    await build.close()
  }
}

function publishDepsEntry(root: string, dir: string, updateFiles: boolean): void {
  const pkg = readPackageJson(root) as { files?: unknown }
  if (!Array.isArray(pkg.files))
    return
  const files = pkg.files.filter((item): item is string => typeof item === 'string')
  if (filesCoverOutput(files, dir))
    return
  const entry = publishEntryPath(dir)
  if (!updateFiles)
    throw new Error(`dsh-client-hoist: package.json "files" does not publish ${entry}; add it, or use DshClientHoist({ files: true })`)
  pkg.files = [...files, entry]
  writeFileSync(join(root, 'package.json'), `${JSON.stringify(pkg, null, 2)}\n`)
}

async function emitSharedBundles(build: HoistBuild, updateFiles: boolean): Promise<void> {
  const { root, outDir, share } = build
  if (build.format !== undefined && build.format !== 'cjs')
    throw new Error('dsh-client-hoist: the client build must use format "cjs", because DSH loads client.js as a module factory')
  const pkg = readPackageJson(root)
  const dir = relativeOutDir(root, outDir)
  const exported = clientExportDirectory(pkg)
  if (exported !== undefined && exported !== dir)
    throw new Error(`dsh-client-hoist: exports["./client"] lives in "${exported}" but the build writes client.js to "${dir}"; client.deps.json must sit next to client.js`)
  const deps: Record<string, DepRecord> = {}
  const output: { path: string, code: string }[] = []
  for (const lib of share) {
    const installed = resolveInstalledPackage(root, packageNameOf(lib))
    const parts = versionParts(installed.version)
    if (parts === undefined)
      throw new Error(`dsh-client-hoist: ${lib} ${installed.version} is not a semantic version`)
    const code = await bundleSharedLibrary(root, lib, `${lib}@${parts.major}`)
    const hash = createHash('sha256').update(code).digest('hex').slice(0, 8)
    const file = clientFilePath(lib, installed.version, hash)
    deps[lib] = { version: installed.version, major: parts.major, minor: parts.minor, file }
    output.push({ path: join(outDir, file), code })
  }
  mkdirSync(outDir, { recursive: true })
  for (const file of output)
    writeFileSync(file.path, file.code)
  writeFileSync(join(outDir, DEPS_FILE), `${JSON.stringify({ format: DEPS_FORMAT, deps }, null, 2)}\n`)
  publishDepsEntry(root, dir, updateFiles)
}

export function DshClientHoist(options: DshClientHoistOptions = {}): TsdownPlugin {
  const updateFiles = options.files ?? true
  const build: HoistBuild = { root: process.cwd(), outDir: '', format: undefined, share: [], emitted: false }
  return {
    name: 'dsh-client-hoist',
    tsdownConfig(config: UserConfig) {
      build.root = config.cwd ?? process.cwd()
      const pkg = readPackageJson(build.root)
      build.share = readSharedLibraries(pkg, typeof pkg.name === 'string' ? pkg.name : build.root)
      if (build.share.length === 0)
        return
      addExternal(config, build.share)
    },
    tsdownConfigResolved(resolved: ResolvedConfig) {
      build.root = resolved.cwd
      build.outDir = resolved.outDir
      build.format = resolved.format
    },
    async writeBundle() {
      if (build.emitted || build.share.length === 0)
        return
      build.emitted = true
      await emitSharedBundles(build, updateFiles)
    },
  }
}
