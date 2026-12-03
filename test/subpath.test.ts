import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { build } from 'tsdown'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { DshClientHoist } from '../src/utils/tsdown'

interface DepRecord {
  version: string
  major: number
  minor: number
  file: string
}

let root: string

async function writeJson(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`)
}

async function install(root: string): Promise<void> {
  const dir = join(root, 'node_modules', 'fake-lib')
  await mkdir(dir, { recursive: true })
  await writeJson(join(dir, 'package.json'), {
    name: 'fake-lib',
    version: '1.4.2',
    type: 'module',
    exports: { '.': './index.js', './sub': './sub.js' },
    files: ['index.js', 'sub.js'],
  })
  await writeFile(join(dir, 'index.js'), `export const marker = 'fake-lib-root-marker'\n`)
  await writeFile(join(dir, 'sub.js'), `export { marker } from './index.js'\nexport const sub = 'fake-lib-sub-marker'\n`)
}

describe('share subpaths', () => {
  beforeAll(async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-client-hoist-'))
    await install(root)
    await mkdir(join(root, 'src'), { recursive: true })
    await writeJson(join(root, 'package.json'), {
      name: 'subpath-fixture',
      version: '0.0.0',
      type: 'module',
      private: true,
      files: ['src'],
      exports: { '.': './dist/index.js', './client': './dist/client.cjs' },
      dsh: {
        client: {
          platform: 'web',
          share: ['fake-lib/sub'],
          inject: ['dsh-client-hoist'],
        },
      },
    })
    await writeFile(join(root, 'src', 'client.js'), `import { sub } from 'fake-lib/sub'\nexport const value = sub\n`)

    await build({
      config: false,
      cwd: root,
      entry: { client: 'src/client.js' },
      format: 'cjs',
      platform: 'browser',
      outDir: 'dist',
      outExtensions: () => ({ js: '.cjs' }),
      plugins: [DshClientHoist()],
    })
  })

  afterAll(async () => {
    await rm(root, { recursive: true, force: true })
  })

  async function readManifest(): Promise<{ deps: Record<string, DepRecord> }> {
    return JSON.parse(await readFile(join(root, 'dist', 'client.deps.json'), 'utf8')) as { deps: Record<string, DepRecord> }
  }

  it('records the subpath under its own key and file name', async () => {
    const { deps } = await readManifest()
    const dep = deps['fake-lib/sub']
    expect(dep).toMatchObject({ version: '1.4.2', major: 1, minor: 4 })
    expect(dep!.file).toMatch(/^client\.fake-lib-sub\.1\.4\.2\.[0-9a-f]{8}\.js$/u)
  })

  it('registers the copy as a module of its own package and major', async () => {
    const { deps } = await readManifest()
    const code = await readFile(join(root, 'dist', deps['fake-lib/sub']!.file), 'utf8')
    expect(code).toContain('__ModuleLoader__.load({id:"fake-lib/sub@1"')
    expect(code).toContain('fake-lib-sub-marker')
  })

  it('externalizes the subpath instead of bundling a second copy into client.js', async () => {
    const code = await readFile(join(root, 'dist', 'client.cjs'), 'utf8')
    expect(code).toContain('require("fake-lib/sub")')
    expect(code).not.toContain('fake-lib-sub-marker')
    expect(code).not.toContain('fake-lib-root-marker')
  })

  it('publishes the manifest next to client.js', async () => {
    const pkg = JSON.parse(await readFile(join(root, 'package.json'), 'utf8')) as { files: string[] }
    expect(pkg.files).toContain('dist/client.deps.json')
  })
})
