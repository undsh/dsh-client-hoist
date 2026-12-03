export const DEPS_FORMAT = 1
export const DEPS_FILE_NAME = 'client.deps.json'

export interface DepRecord {
  version: string
  major: number
  minor: number
  file: string
}

export interface DepsManifest {
  format: typeof DEPS_FORMAT
  deps: Record<string, DepRecord>
}

export interface ClientDepsRow {
  id: string
  rev: string
  deps: DepsManifest
}

export interface HoistGroup {
  id: string
  lib: string
  major: number
  version: string
  owner: string
  rev: string
  file: string
}

export interface HoistModel {
  groups: HoistGroup[]
  ownerMap: Record<string, Record<string, string>>
  defaults: Record<string, string>
}

export const CLIENT_FILE_NAME = /^client\.[A-Za-z0-9][\w.-]*\.js$/

const CLIENT_BUNDLE_PREFIX = 'client.'
const CLIENT_NODE_PREFIX = 'client.node.'
const VERSION_PATTERN = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Z.-]+))?(?:\+[0-9A-Z.-]+)?$/i

export function moduleId(lib: string, major: number): string {
  return `${lib}@${major}`
}

export function isClientBundleFileName(file: string): boolean {
  return CLIENT_FILE_NAME.test(file) && !file.startsWith(CLIENT_NODE_PREFIX)
}

export function clientFilePath(lib: string, version: string, hash: string): string {
  return `${CLIENT_BUNDLE_PREFIX}${libFileSlug(lib)}.${version.replace(/\+.*$/u, '')}.${hash}.js`
}

export function libFileSlug(lib: string): string {
  return lib.replace(/^@/u, '').replace(/[^\w.-]/gu, '-')
}

interface ParsedVersion {
  main: [number, number, number]
  pre: string[]
}

function parseVersion(version: string): ParsedVersion | undefined {
  const match = VERSION_PATTERN.exec(version)
  if (match === null)
    return undefined
  const pre = match[4]
  return {
    main: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: pre === undefined ? [] : pre.split('.'),
  }
}

export function versionParts(version: string): { major: number, minor: number } | undefined {
  const parsed = parseVersion(version)
  if (parsed === undefined)
    return undefined
  return { major: parsed.main[0], minor: parsed.main[1] }
}

function comparePrerelease(left: string[], right: string[]): number {
  if (left.length === 0 || right.length === 0)
    return right.length - left.length
  for (let index = 0; index < Math.min(left.length, right.length); index++) {
    const a = left[index]!
    const b = right[index]!
    if (a === b)
      continue
    const numeric = /^\d+$/u
    if (numeric.test(a) && numeric.test(b))
      return Number(a) - Number(b)
    return a < b ? -1 : 1
  }
  return left.length - right.length
}

export function compareVersions(left: string, right: string): number {
  const a = parseVersion(left)
  const b = parseVersion(right)
  if (a === undefined || b === undefined)
    return left < right ? -1 : left > right ? 1 : 0
  for (let index = 0; index < 3; index++) {
    const delta = a.main[index]! - b.main[index]!
    if (delta !== 0)
      return delta
  }
  return comparePrerelease(a.pre, b.pre)
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function readDepRecord(subject: string, lib: string, value: unknown): DepRecord {
  if (!isRecord(value))
    throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}] must be an object`)
  const { version, major, minor, file } = value
  if (typeof version !== 'string' || version === '')
    throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}].version must be a non-empty string`)
  if (typeof major !== 'number' || !Number.isInteger(major) || major < 0)
    throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}].major must be a non-negative integer`)
  if (typeof minor !== 'number' || !Number.isInteger(minor) || minor < 0)
    throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}].minor must be a non-negative integer`)
  if (typeof file !== 'string' || !isClientBundleFileName(file))
    throw new Error(`dsh-client-hoist: ${subject} deps[${JSON.stringify(lib)}].file must be a client.<name>.js sibling of client.js`)
  return { version, major, minor, file }
}

export function parseDepsManifest(subject: string, value: unknown): DepsManifest {
  if (!isRecord(value))
    throw new Error(`dsh-client-hoist: ${subject} must be a JSON object`)
  if (value.format !== DEPS_FORMAT)
    throw new Error(`dsh-client-hoist: ${subject} format must be ${DEPS_FORMAT}`)
  if (!isRecord(value.deps))
    throw new Error(`dsh-client-hoist: ${subject} deps must be an object`)
  const deps: Record<string, DepRecord> = {}
  for (const [lib, record] of Object.entries(value.deps))
    deps[lib] = readDepRecord(subject, lib, record)
  return { format: DEPS_FORMAT, deps }
}

export function buildHoistModel(rows: readonly ClientDepsRow[]): HoistModel {
  const groups = new Map<string, HoistGroup>()
  const ownerMap: Record<string, Record<string, string>> = {}
  const highestMajor = new Map<string, number>()
  for (const row of rows) {
    const owned: Record<string, string> = {}
    for (const [lib, dep] of Object.entries(row.deps.deps)) {
      const id = moduleId(lib, dep.major)
      owned[lib] = id
      const current = groups.get(id)
      if (current === undefined || compareVersions(dep.version, current.version) > 0) {
        groups.set(id, {
          id,
          lib,
          major: dep.major,
          version: dep.version,
          owner: row.id,
          rev: row.rev,
          file: dep.file,
        })
      }
      const major = highestMajor.get(lib)
      if (major === undefined || dep.major > major)
        highestMajor.set(lib, dep.major)
    }
    if (Object.keys(owned).length > 0)
      ownerMap[row.id] = owned
  }
  const defaults: Record<string, string> = {}
  for (const [lib, major] of highestMajor)
    defaults[lib] = moduleId(lib, major)
  return {
    groups: [...groups.values()].sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0),
    ownerMap,
    defaults,
  }
}
