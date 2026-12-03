<p align='center'><img src='./icon.svg' width='72' alt='dsh-client-hoist icon' /></p>

<h1 align='center'>dsh-client-hoist</h1>

<p align='center'>Share one runtime copy of a browser dependency across DSH client plugins.</p>

<p align='center'>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/v/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm version"></a>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/dm/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm downloads"></a>
<a href="https://github.com/undsh/dsh-client-hoist/blob/main/LICENSE.md"><img src="https://img.shields.io/github/license/undsh/dsh-client-hoist.svg?style=flat&colorA=080f12&colorB=1fa669" alt="License"></a>
</p>

<p align='center'><a href="./README.md">中文</a> | English</p>

## Why?

Each DSH client plugin ships a self-contained `client.js`: apart from `react`, `react-dom`, and `@deepseek-ai/*`, dependencies are bundled into its own artifact. When two plugins both use `@tanstack/react-query`, the page ends up with two unrelated copies. Doubled bytes are just the symptom; module identity is the real problem — the context and cache a `QueryClientProvider` sets up in one copy are invisible to `useQueryClient` from the other. Declaring the library in `dependencies` changes nothing either: each artifact still requires its own copy.

`dsh-client-hoist` lets one copy be reused across plugins: at build time the libraries listed in `share` are externalized from `client.js` and bundled once per library; at runtime the host groups copies by name and major, injects a single file per group, and remaps each plugin's `require` to the major it declared. Plugins keep publishing, building, and upgrading on their own — no monorepo, no shared build tool.

```mermaid
flowchart LR
  A["plugin A: react-query 5.x"] --> G["group by name + major"]
  B["plugin B: react-query 5.x"] --> G
  G --> S["one copy: both plugins see the same module instance"]
```

What is shared is the module instance, not two artifacts stitched together and picked between: plugins on different majors (5.x and 4.x) still get one copy each, they just stop duplicating within a major.

## Install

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

## How it works

- Build: `share` entries are externalized, bundled once per library, and recorded in `client.deps.json`; the plugin appends `<output>/client.deps.json` to `files`.
- Runtime: the host groups copies by name and major, injects one file per group, and remaps each plugin's `require` to the major it declared. A plugin without a declaration falls back to the highest major.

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
