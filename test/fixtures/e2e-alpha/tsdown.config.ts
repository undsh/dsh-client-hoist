import type { UserConfig } from 'tsdown'
import { defineConfig } from 'tsdown'
// eslint-disable-next-line antfu/no-import-dist
import { DshClientHoist } from '../../../dist/tsdown.js'

const id = JSON.stringify('e2e-alpha')

const common: UserConfig = {
  outDir: 'dist',
  format: 'esm',
  outExtensions: () => ({ js: '.js' }),
  deps: { neverBundle: ['react', 'react/jsx-runtime', 'react-dom', 'react-dom/client', /^@deepseek-ai\//] },
}

export default defineConfig([
  {
    ...common,
    entry: { index: 'src/index.ts' },
    sourcemap: false,
    clean: true,
  },
  {
    ...common,
    entry: { client: 'src/client.ts' },
    format: 'cjs',
    outExtensions: () => ({ js: '.cjs' }),
    define: { 'process.env.NODE_ENV': JSON.stringify('production') },
    banner: `window.__ModuleLoader__.load({id:${id},factory:(require)=>{var module={exports:{}};var exports=module.exports;`,
    footer: 'return module.exports;}});',
    sourcemap: true,
    minify: true,
    clean: false,
    plugins: [DshClientHoist()],
  },
])
