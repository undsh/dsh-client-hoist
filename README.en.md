<p align='center'><img src='./icon.svg' width='72' alt='dsh-client-hoist icon' /></p>

<h1 align='center'>dsh-client-hoist</h1>

<p align='center'>Share one runtime copy of a browser dependency across DSH client plugins.</p>

<p align='center'>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/v/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm version"></a>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/dm/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm downloads"></a>
<a href="https://github.com/undsh/dsh-client-hoist/blob/main/LICENSE.md"><img src="https://img.shields.io/github/license/undsh/dsh-client-hoist.svg?style=flat&colorA=080f12&colorB=1fa669" alt="License"></a>
</p>

<p align='center'><a href="./README.md">中文</a> | English</p>

> No tree-shaking: a shared copy is compiled for the whole entry. Use it only for large libraries every plugin imports whole from the same entry (`echarts/core`, `recharts`).

## Why?

Plugins bundle their dependencies into `client.js`, so two plugins on the same library put two copies on the page: downloaded, parsed, and initialized twice. For a chart library of a few hundred KB to 1 MB, that is the whole page twice over.

`dsh-client-hoist` externalizes these libraries, builds one copy per entry, then injects one file per entry + major group at runtime while remapping each plugin's `require`. Plugins still publish and build on their own.

```mermaid
flowchart LR
  A["plugin A: recharts"] --> G["group by name + major"]
  B["plugin B: recharts"] --> G
  G --> S["one copy: loaded once per page"]
```

## Install

Requires DSH `^0.4.0-rc.1` (DSH 0.4.x with Cordis 4.3); projects still on DSH 0.3.x should stay on `dsh-client-hoist@0.3.0`.

```bash
pnpm add dsh-client-hoist
pnpm add @tanstack/react-query -D # Since the default behavior is to bundle copies, it's not necessary to declare in dependencies.
```

## Usage

Enable it next to your plugin in `cordis.patch.yml`:

```yaml
- insert:
    - id: my-plugin
      name: dsh-my-plugin
    - id: dsh-client-hoist
      name: dsh-client-hoist
```

Declare what to share in `package.json`:

```json
{
  "dsh": {
    "client": {
      "platform": "web",
      "share": ["@tanstack/react-query"],
      "inject": ["dsh-client-hoist"]
    }
  },
  "devDependencies": {
    "@tanstack/react-query": "^5.107.1"
  }
}
```

Wrap the client build in `tsdown.config.ts`:

```ts
import { DshClientHoist } from 'dsh-client-hoist/tsdown'

export default defineConfig([
  { /* host build */ },
  {
    entry: { client: 'src/client/index.tsx' },
    format: 'cjs',
    plugins: [DshClientHoist()],
  },
])
```

Import as usual. `client.js` keeps only `require('@tanstack/react-query')`, and the build emits one copy per library plus a manifest:

```
dist/client.js
dist/client.tanstack-react-query.5.107.1.9f3c1a2b.js
dist/client.deps.json
```

## Examples

The bigger the library, the bigger the win:

| Library | One copy |
| --- | --- |
| `@tanstack/react-query` | tens of KB |
| `recharts` | hundreds of KB |
| `echarts` | about 1 MB |

Entries may be subpaths: `echarts/core` and `echarts/charts` count as separate copies. Sharing is per package — once a package is declared, every subpath your code imports has to be declared too, or the runtime reports a missing module.

## How it works

- Build: `share` entries (a package or a subpath) are externalized, bundled once per entry, and recorded in `client.deps.json`; the plugin appends `<output>/client.deps.json` to `files`.
- Runtime: the host groups copies by entry and major, injects one file per group, and remaps each plugin's `require` to the major it declared. A plugin without a declaration falls back to the highest major of that entry.

`react`, `react-dom`, and `@deepseek-ai/*` are already external, so keep them out of `share`. Use `DshClientHoist({ files: false })` to validate `files` instead of editing `package.json`.

The remap wraps `makeRequire`, an internal client module-system method; a signature change in DSH is the one place this package would break.

## Development

```bash
pnpm install
pnpm run build
pnpm run test -- --run
```

E2E boots a real DSH instance and Chromium. `DSH_E2E_CLI` selects a specific `dsh` binary.

## License

[MIT](./LICENSE.md)

Plugin icon from [Phosphor Icons](https://phosphoricons.com) (MIT).
