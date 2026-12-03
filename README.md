<p align='center'><img src='./icon.svg' width='72' alt='dsh-client-hoist icon' /></p>

<h1 align='center'>dsh-client-hoist</h1>

<p align='center'>让多个 DSH 客户端插件共用同一份浏览器依赖。</p>

<p align='center'>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/v/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm version"></a>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/dm/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm downloads"></a>
<a href="https://github.com/undsh/dsh-client-hoist/blob/main/LICENSE.md"><img src="https://img.shields.io/github/license/undsh/dsh-client-hoist.svg?style=flat&colorA=080f12&colorB=1fa669" alt="License"></a>
</p>

<p align='center'>中文 | <a href="./README.en.md">English</a></p>

## 安装

```bash
pnpm add dsh-client-hoist
pnpm add @tanstack/react-query -D # 由于默认会打包为副本，所以不需要放在 dependencies 里
```

## 使用

在业务插件的 `cordis.patch.yml` 里插入：

```yaml
- insert:
    - id: my-plugin
      name: dsh-my-plugin
    - id: dsh-client-hoist
      name: dsh-client-hoist
```

在 `package.json` 里声明要共享的库：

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

在客户端构建里挂上插件：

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

代码里照常 `import`。`client.js` 只留下 `require('@tanstack/react-query')`，构建会额外产出一份副本和清单：

```
dist/client.js
dist/client.tanstack-react-query.5.107.1.9f3c1a2b.js
dist/client.deps.json
```

## 机制

- 构建：`share` 里的库被外置，每个库单独打一份副本并写入 `client.deps.json`；插件同时把 `<output>/client.deps.json` 补进 `files`。
- 运行时：宿主按「库名 + major」分组，每组只注入一个文件，并把每个插件的 `require` 重映射到它声明的 major；没有声明的插件使用该库最高的 major。

`react`、`react-dom`、`@deepseek-ai/*` 本来就 external，不要写进 `share`。用 `DshClientHoist({ files: false })` 可以只校验 `files`、不改 `package.json`。

重映射包了一层 `makeRequire`——客户端模块系统的内部方法，这是本包唯一依赖非公开接口的地方。

## 开发

```bash
pnpm install
pnpm run build
pnpm run test -- --run
```

E2E 会启动真实的 DSH 与 Chromium；`DSH_E2E_CLI` 可以指定 `dsh` 可执行文件。

## License

[MIT](./LICENSE.md)

插件图标来自 [Phosphor Icons](https://phosphoricons.com)（MIT）。
