import type { UserConfig } from 'tsdown'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'tsdown'

export const dshExternal = [
  'react',
  'react/jsx-runtime',
  'react-dom',
  'react-dom/client',
  /^@deepseek-ai\//,
]

const pkg = JSON.parse(readFileSync(join(process.cwd(), 'package.json'), 'utf8')) as { name: string }
const id = JSON.stringify(pkg.name)
const srcDirectory = fileURLToPath(new URL('./src', import.meta.url)).replaceAll('\\', '/')

const common: UserConfig = {
  alias: { '@': srcDirectory },
  outDir: 'dist',
  format: 'esm',
  outExtensions: () => ({ js: '.js' }),
  deps: { neverBundle: [...dshExternal, 'tsdown'] },
}

export default defineConfig([
  {
    ...common,
    entry: { index: 'src/index.ts' },
    dts: true,
    sourcemap: false,
    clean: true,
    publint: true,
  },
  {
    ...common,
    entry: { tsdown: 'src/utils/tsdown.ts' },
    dts: true,
    sourcemap: false,
    clean: false,
  },
  {
    ...common,
    entry: { client: 'src/client.ts' },
    format: 'cjs',
    outExtensions: () => ({ js: '.cjs' }),
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    banner: `window.__ModuleLoader__.load({id:${id},factory:(require)=>{var module={exports:{}};var exports=module.exports;`,
    footer: 'return module.exports;}});',
    dts: false,
    sourcemap: true,
    minify: true,
    clean: false,
  },
])
