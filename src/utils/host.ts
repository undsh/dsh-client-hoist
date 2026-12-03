import type { ClientModuleRegistry } from '@deepseek-ai/dsh-client-modules'
import type { ClientDepsRow, DepsManifest } from './registry'
import { readFileSync, statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { DEPS_FILE_NAME, parseDepsManifest } from './registry'

interface CachedManifest {
  mtimeMs: number
  size: number
  manifest: DepsManifest
}

const manifests = new Map<string, CachedManifest>()

function readManifest(pkgName: string, path: string): DepsManifest | undefined {
  let stats
  try {
    stats = statSync(path)
  }
  catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT')
      return undefined
    throw error
  }
  const cached = manifests.get(path)
  if (cached !== undefined && cached.mtimeMs === stats.mtimeMs && cached.size === stats.size)
    return cached.manifest
  let raw: unknown
  try {
    raw = JSON.parse(readFileSync(path, 'utf8'))
  }
  catch (error) {
    throw new Error(`dsh-client-hoist: ${pkgName} ${path} is not readable JSON`, { cause: error })
  }
  const manifest = parseDepsManifest(`${pkgName} ${DEPS_FILE_NAME}`, raw)
  manifests.set(path, { mtimeMs: stats.mtimeMs, size: stats.size, manifest })
  return manifest
}

export function collectClientDeps(registry: ClientModuleRegistry): ClientDepsRow[] {
  const rows: ClientDepsRow[] = []
  for (const entry of registry.graph().entries) {
    const clientPath = registry.clientPath(entry.id)
    if (clientPath === undefined)
      continue
    const manifest = readManifest(entry.id, join(dirname(clientPath), DEPS_FILE_NAME))
    if (manifest === undefined)
      continue
    rows.push({ id: entry.id, rev: entry.rev, deps: manifest })
  }
  return rows
}
