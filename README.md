<p align='center'><img src='./icon.svg' width='72' alt='dsh-client-hoist icon' /></p>

<h1 align='center'>dsh-client-hoist</h1>

<p align='center'>让多个 DSH 客户端插件共用同一份浏览器依赖。</p>

<p align='center'>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/v/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm version"></a>
<a href="https://npmx.dev/package/dsh-client-hoist"><img src="https://img.shields.io/npm/dm/dsh-client-hoist?style=flat&colorA=080f12&colorB=1fa669" alt="npm downloads"></a>
<a href="https://github.com/undsh/dsh-client-hoist/blob/main/LICENSE.md"><img src="https://img.shields.io/github/license/undsh/dsh-client-hoist.svg?style=flat&colorA=080f12&colorB=1fa669" alt="License"></a>
</p>

<p align='center'>中文 | <a href="./README.en.md">English</a></p>

> 不支持 tree-shaking：共享副本按条目整包编译，建议只在体积大、各插件都整包引用同一入口的库上使用（如 `echarts/core`、`recharts`）。

## Why？

插件各自把依赖打进 `client.js`：两个插件共用同一个库，页面里就有两份副本，下载、解析、初始化都要来两遍。图表库这类几百 KB 到 1 MB 的依赖重复一次，整页就多背一次。

`dsh-client-hoist` 把这类库从 `client.js` 外置，每个条目只打一份；运行时按「条目 + major」注入一份，再把各插件的 `require` 重映射过去。插件照旧独立发布、独立构建。

```mermaid
flowchart LR
  A["插件 A：recharts"] --> G["按「库名 + major」分组"]
  B["插件 B：recharts"] --> G
  G --> S["一份副本：页面只加载一次"]
```

## 安装

需要 DSH `^0.4.0-rc.1`（DSH 0.4.x 与 Cordis 4.3）；仍在使用 DSH 0.3.x 的项目请保留 `dsh-client-hoist@0.3.0`。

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

## 用例

体积越大收益越大：

| 库 | 单份大小 |
| --- | --- |
| `@tanstack/react-query` | 几十 KB |
| `recharts` | 几百 KB |
| `echarts` | 约 1 MB |

条目可以是子路径，`echarts/core`、`echarts/charts` 各算一份；共享按包生效，声明了某个包之后，代码里用到的子路径都要一并声明，否则运行时会报找不到模块。

## 机制

- 构建：`share` 的条目（包名或子路径）被外置，每个条目单独打一份副本并写入 `client.deps.json`；插件同时把 `<output>/client.deps.json` 补进 `files`。
- 运行时：宿主按「条目 + major」分组，每组只注入一个文件，并把每个插件的 `require` 重映射到它声明的 major；没有声明的插件使用该条目最高的 major。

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
