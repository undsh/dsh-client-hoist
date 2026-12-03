import type { Page } from 'playwright'
import { existsSync } from 'node:fs'
import { readFile, rm } from 'node:fs/promises'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { x } from 'tinyexec'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { commands } from './setup'

const REPO_ROOT = fileURLToPath(new URL('../..', import.meta.url))
const FIXTURE_ROOT = join(REPO_ROOT, 'test', 'fixtures')
const TSDOWN_RUNNER = join(REPO_ROOT, 'node_modules', 'tsdown', 'dist', 'run.mjs')
const FIXTURES = ['e2e-alpha', 'e2e-beta', 'e2e-gamma'] as const
const PROBE_TIMEOUT_MS = 60_000
const POLL_INTERVAL_MS = 100

interface DepRecord {
  version: string
  major: number
  minor: number
  file: string
}

interface DepsManifest {
  format: number
  deps: Record<string, DepRecord>
}

interface ProbeSnapshot {
  length: number
  unique: number
  owners: string[]
  alphaBetaSame: boolean
  gammaDistinct: boolean
}

let fixturePage: Page | undefined
let mittDep: DepRecord | undefined

function requirePage(): Page {
  if (fixturePage === undefined)
    throw new Error('DSH page was not launched')
  return fixturePage
}

function requireMittDep(): DepRecord {
  if (mittDep === undefined)
    throw new Error('the alpha fixture client.deps.json was not read')
  return mittDep
}

function diagnostics(message: string): string {
  const errors = commands.pageErrors()
  if (errors.length === 0)
    return message
  return `${message}\npage/console errors:\n${errors.map(error => `  ${error}`).join('\n')}`
}

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/gu, '\\$&')
}

function assertRepositoryBuilt(): void {
  if (!existsSync(join(REPO_ROOT, 'dist', 'tsdown.js')))
    throw new Error('dist/tsdown.js is missing; run `pnpm run build` before the E2E suite')
  if (!existsSync(TSDOWN_RUNNER))
    throw new Error(`tsdown CLI is missing at ${TSDOWN_RUNNER}; run pnpm install`)
}

async function buildFixture(name: string): Promise<void> {
  const directory = join(FIXTURE_ROOT, name)
  await rm(join(directory, 'dist'), { recursive: true, force: true })
  const result = await x(process.execPath, [TSDOWN_RUNNER], {
    timeout: 120_000,
    throwOnError: false,
    nodeOptions: {
      cwd: directory,
      env: { ...process.env, NO_COLOR: '1' },
      stdio: 'pipe',
      windowsHide: true,
    },
  })
  if (result.exitCode !== 0)
    throw new Error(`fixture ${name} failed to build (exit ${result.exitCode}):\n${result.stdout}\n${result.stderr}`)
}

async function readManifest(name: string): Promise<DepsManifest> {
  return JSON.parse(await readFile(join(FIXTURE_ROOT, name, 'dist', 'client.deps.json'), 'utf8')) as DepsManifest
}

async function readProbe(page: Page): Promise<ProbeSnapshot> {
  return page.evaluate(() => {
    const probe = (globalThis as typeof globalThis & {
      __dshHoistE2E?: { mitt?: unknown[], owners?: Record<string, unknown> }
    }).__dshHoistE2E
    const list = probe?.mitt ?? []
    const owners = probe?.owners ?? {}
    const alpha = owners['e2e-alpha']
    const beta = owners['e2e-beta']
    const gamma = owners['e2e-gamma']
    return {
      length: list.length,
      unique: new Set(list).size,
      owners: Object.keys(owners).sort(),
      alphaBetaSame: alpha !== undefined && beta !== undefined && alpha === beta,
      gammaDistinct: alpha !== undefined && gamma !== undefined && alpha !== gamma,
    }
  })
}

async function waitForProbe(
  page: Page,
  predicate: (snapshot: ProbeSnapshot) => boolean,
  description: string,
): Promise<ProbeSnapshot> {
  const deadline = Date.now() + PROBE_TIMEOUT_MS
  let snapshot = await readProbe(page)
  while (!predicate(snapshot)) {
    if (Date.now() > deadline)
      throw new Error(diagnostics(`${description} (probe: ${JSON.stringify(snapshot)})`))
    await new Promise(resolve => setTimeout(resolve, POLL_INTERVAL_MS))
    snapshot = await readProbe(page)
  }
  return snapshot
}

function waitForThreeConsumers(page: Page): Promise<ProbeSnapshot> {
  return waitForProbe(page, snapshot => snapshot.length === 3, 'the three client fixtures did not all push their mitt import')
}

describe('dsh-client-hoist shared runtime', () => {
  beforeAll(async () => {
    assertRepositoryBuilt()
    for (const name of FIXTURES)
      await buildFixture(name)
    const alpha = await readManifest('e2e-alpha')
    mittDep = alpha.deps.mitt
    if (mittDep === undefined)
      throw new Error('e2e-alpha client.deps.json does not declare mitt')
    fixturePage = await commands.launch()
  })

  afterAll(commands.close)

  it('registers all three fixtures in the boot graph', async () => {
    const ids = await requirePage().evaluate(() => {
      const boot = (globalThis as typeof globalThis & {
        __DSH_BOOT__?: { entries?: Array<{ id?: unknown }> }
      }).__DSH_BOOT__
      return (boot?.entries ?? []).flatMap(entry => typeof entry.id === 'string' ? [entry.id] : [])
    })
    for (const name of FIXTURES)
      expect(ids, diagnostics(`boot graph entries: ${JSON.stringify(ids)}`)).toContain(name)
  })

  it('materializes one mitt import from every fixture', async () => {
    const snapshot = await waitForThreeConsumers(requirePage())
    expect(snapshot.length, diagnostics(`probe snapshot: ${JSON.stringify(snapshot)}`)).toBe(3)
  })

  it('shares alpha and beta mitt instances while gamma keeps another one', async () => {
    const snapshot = await waitForThreeConsumers(requirePage())
    expect(snapshot.owners, diagnostics(`probe owners: ${JSON.stringify(snapshot.owners)}`)).toEqual([...FIXTURES])
    expect(snapshot.unique, diagnostics(`probe snapshot: ${JSON.stringify(snapshot)}`)).toBe(2)
    expect(snapshot.alphaBetaSame, diagnostics('alpha and beta resolved different mitt instances')).toBe(true)
    expect(snapshot.gammaDistinct, diagnostics('gamma resolved the same mitt instance as alpha')).toBe(true)
  })

  it('loads the shared mitt bundle exactly once from a revisioned URL', async () => {
    const page = requirePage()
    await waitForThreeConsumers(page)
    const observed = await page.evaluate(() => {
      const scriptSources = [...document.querySelectorAll<HTMLScriptElement>('script[src*="client.mitt."]')]
        .map(element => element.src)
      const resourceNames = performance.getEntriesByType('resource')
        .map(entry => entry.name)
        .filter(name => /client\.mitt\./u.test(name))
      return { scriptSources, resourceNames }
    })

    expect(observed.scriptSources, diagnostics(`shared script tags: ${JSON.stringify(observed.scriptSources)}`)).toHaveLength(1)
    expect(observed.resourceNames, diagnostics(`shared resource entries: ${JSON.stringify(observed.resourceNames)}`)).toHaveLength(1)

    const dep = requireMittDep()
    const filePattern = new RegExp(`^client\\.mitt\\.${escapeRegExp(dep.version)}\\.[0-9a-f]{8}\\.js$`, 'u')
    for (const [label, source] of [['script', observed.scriptSources[0]], ['resource', observed.resourceNames[0]]] as const) {
      if (source === undefined)
        throw new Error(diagnostics(`missing ${label} URL for the shared mitt bundle`))
      const url = new URL(source)
      const fileName = url.pathname.slice(url.pathname.lastIndexOf('/') + 1)
      expect(url.pathname, diagnostics(`${label} URL ${source} is not served by a sharing fixture`)).toMatch(/^\/plugins\/(?:e2e-alpha|e2e-beta)\//u)
      expect(fileName, diagnostics(`${label} URL ${source} does not name the declared shared bundle ${dep.file}`)).toBe(dep.file)
      expect(fileName, diagnostics(`${label} file ${fileName} does not carry version ${dep.version} and an 8-character hash`)).toMatch(filePattern)
      expect(url.searchParams.get('rev') ?? '', diagnostics(`${label} URL ${source} has no revision`)).not.toBe('')
    }
  })

  it('registers the shared bundle factory as mitt@3', async () => {
    const page = requirePage()
    await waitForThreeConsumers(page)
    const source = await page.evaluate(() =>
      document.querySelector<HTMLScriptElement>('script[src*="client.mitt."]')?.src ?? '',
    )
    if (source === '')
      throw new Error(diagnostics('the shared mitt script tag is missing'))
    const url = new URL(source)
    const response = await commands.request(`${url.pathname}${url.search}`)
    expect(response.status, diagnostics(`GET ${url.pathname} returned HTTP ${response.status}`)).toBe(200)
    expect(typeof response.body, diagnostics(`GET ${url.pathname} did not return text`)).toBe('string')
    expect(response.body as string, diagnostics(`GET ${url.pathname} did not register the shared factory`)).toContain('__ModuleLoader__.load({id:"mitt@3"')
  })

  it('boots without page errors or console errors', async () => {
    await waitForThreeConsumers(requirePage())
    const errors = commands.pageErrors()
    expect(errors, diagnostics('the page reported errors while loading the sharing fixtures')).toEqual([])
  })

  it('keeps one shared instance across a DSH restart', async () => {
    fixturePage = await commands.restart()
    const snapshot = await waitForThreeConsumers(fixturePage)
    expect(snapshot.unique, diagnostics(`probe snapshot after restart: ${JSON.stringify(snapshot)}`)).toBe(2)
    expect(snapshot.alphaBetaSame, diagnostics('alpha and beta resolved different mitt instances after restart')).toBe(true)
    expect(snapshot.gammaDistinct, diagnostics('gamma resolved the same mitt instance as alpha after restart')).toBe(true)
    const errors = commands.pageErrors()
    expect(errors, diagnostics('the page reported errors after restarting DSH')).toEqual([])
  })
})
