<p align='center'><img src='./icon.svg' width='72' alt='dsh-client-hoist icon' /></p>

<h1 align='center'>dsh-client-hoist</h1>

<p align='center'>Share one runtime copy of a browser dependency across DSH client plugins.</p>

<p align='center'>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/v/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm version"></a>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/dm/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm downloads"></a>
<a href="https://github.com/undsh/dsh-client-hoist/blob/main/LICENSE.md"><img src="https://img.shields.io/github/license/undsh/dsh-client-hoist.svg?style=flat&colorA=080f12&colorB=1fa669" alt="License"></a>
</p>

<p align='center'><a href="./README.md">中文</a> | English</p>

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
