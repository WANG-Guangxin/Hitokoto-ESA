# Hitokoto-ESA

用 [阿里云 ESA「函数和 Pages」](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/what-is-functions-and-pages/)
的**边缘函数**（V8 Isolate）搭的一言（Hitokoto）API。句子数据编译进函数包，
运行时不回源、不查库、不发子请求，全球边缘节点就近返回。

接口形状与官方 [v1.hitokoto.cn](https://developer.hitokoto.cn/sentence/) 对齐
（含 `;callback("...")` 这种参数是字符串的 JSONP 写法），
数据来自 [hitokoto-osc/sentences-bundle](https://github.com/hitokoto-osc/sentences-bundle)，
项目移植自 [wgh208/Hitokoto-EdgeOne](https://github.com/wgh208/Hitokoto-EdgeOne)。

## 特性

- 12 个分类（a–l），不传分类则全库随机；`?c=` 可重复传多个；
- `min_length` / `max_length` 按句长筛选；
- 四种输出：`encode=json` / `text` / `js`（写入 CSS 选择器）/ JSONP；
- 完整 CORS（`OPTIONS` 返回 204），浏览器里可直接 `fetch`；
- 数据 gzip + base64 内置在函数包里，12 个分类各自一个模块，
  **按分类懒解压 + isolate 内缓存**，单个函数包约 **1.5 MB**（ESA 上限 4 MB）；
- 加权随机：用预生成的长度直方图一次算出该选哪个分类，不必解压全部 12 个分类；
- `/health` 与响应头 `X-Hitokoto-Version` 便于确认发布是否生效；
- GitHub Actions 每天 03:17（Asia/Shanghai）自动同步官方句子。

## 目录结构

```text
.
├── esa.jsonc                 # ESA 项目配置（entry / edgeFunctionFirst / dev 端口）
├── src/
│   ├── index.js              # ESA 边缘函数入口：export default { fetch }
│   ├── hitokoto.js           # API 逻辑：参数校验、加权随机、解压、编码输出
│   ├── inflate.js            # gzip 解压：优先原生 DecompressionStream，fflate 兜底
│   ├── sentence-index.js     # 自动生成：各分类长度直方图，请勿手改
│   ├── data/
│   │   ├── index.js          # 自动生成：压缩数据索引，请勿手改
│   │   └── a.js … l.js       # 自动生成：gzip + base64 的句子数据
│   └── vendor/               # fflate（MIT，纯 JS gzip 兜底）
├── sentences/                # 官方句子原文（a.json … l.json）与 index.json
├── scripts/
│   ├── build-index.mjs       # 生成索引与 src/data/*.js（支持 --check）
│   ├── sync-sentences.mjs    # 从官方仓库同步句子
│   └── smoke-test.mjs        # 本地冒烟测试（原生 / fflate 各跑一遍）
├── docs/esa-docs.md          # 阿里云 ESA 函数开发文档索引与要点摘录
└── .github/workflows/        # CI、每日同步、可选部署
```

## 本地开发

需要 Node.js ≥ 20（ESA CLI 本身要求 ≥ 18）。

```bash
npm install          # 只为装 esa-cli（开发期依赖）
npm run dev          # esa-cli dev → http://localhost:18080
npm test             # 冒烟测试：16 项检查 ×（原生解压 + fflate 兜底）
npm run check:index  # 校验 sentences/ 与 src/ 生成物是否一致
```

`npm run dev` 用 ESA CLI 的本地运行时模拟线上环境（会带一层 `via: ... [ER]` 的模拟边缘层），
函数不依赖任何运行时网络请求，所以本地行为与线上一致。

## 部署到阿里云 ESA

前提：ESA 里已经**接入并激活**一个站点（函数绑定的域名必须是该站点的子域名），
并已开通「函数和 Pages」。免费版 0 元/月，每月 100 Credits，
边缘函数 5 元/百万次（25 Credits/百万次），个人用基本不会超额。

### 方式 A：控制台导入 GitHub 仓库（推荐）

1. ESA 控制台 → **边缘计算和 AI → 函数和 Pages → 创建 → 导入 Github 仓库**；
2. 授权后选择本仓库；
3. 构建信息：生产分支 `main`，**安装命令留空**（无运行时依赖，只 `import` 源码），
   **构建命令留空**，根目录 `/`；
4. 入口文件、静态资源目录由根目录的 `esa.jsonc` 接管（控制台这两项会被它覆盖），
   所以留空即可；
5. 点「开始部署」，完成后得到一个带 token 的公共预览域名（token 60 分钟有效）；
6. 之后每次推送到 `main` 都会自动构建并发布。

### 方式 B：esa-cli

```bash
npm i -g esa-cli          # 或 npx esa-cli
esa-cli login             # 输入 RAM 用户的 AccessKey（建议只授 AliyunESAFullAccess）
esa-cli commit            # 生成一个代码版本
esa-cli deploy            # 部署到生产环境（加 --environment staging 发测试环境）
```

绑定域名或路由（域名必须已在该 ESA 站点下）：

```bash
esa-cli domain add hitokoto.example.com          # 整域绑定，函数作为该域名源站
esa-cli domain list

esa-cli route add 'hitokoto.example.com/*' example.com   # 只把某段路径交给函数
esa-cli route list
```

> 同一域名同时配了「域名绑定」和「路由」时，**路由优先**；路由按配置顺序匹配，
> 命中第一条即停止。路由必须同时包含主机名和路径，不支持中间通配符和 `?param=1`。

### 方式 C：GitHub Actions 自动部署（可选）

仓库已带 `.github/workflows/deploy.yml`：配置两个 Secret
`ESA_ACCESS_KEY_ID` / `ESA_ACCESS_KEY_SECRET` 后，推送 `src/**` 会跑 `esa-cli deploy`。
没配 Secret 时该工作流会跳过部署，不会报错。若已经用方式 A 接了 GitHub 自动构建，
这个工作流就是重复的，删掉即可。

## API 用法

| 参数 | 说明 | 默认值 |
| --- | --- | --- |
| `c` | 分类：`a` 动画、`b` 漫画、`c` 游戏、`d` 文学、`e` 原创、`f` 来自网络、`g` 其他、`h` 影视、`i` 诗词、`j` 网易云、`k` 哲学、`l` 抖机灵。可重复（`?c=a&c=b`），未知分类按 `a` 处理 | 全库随机 |
| `encode` | `json` / `text` / `js` | `json` |
| `callback` | JSONP 回调函数名（只对 `json` / `js` 生效） | 无 |
| `select` | `encode=js` 时写入的 CSS 选择器 | `.hitokoto` |
| `min_length` | 句子最小长度（含），非负整数 | `0` |
| `max_length` | 句子最大长度（含），非负整数 | `30` |

```bash
curl 'https://hitokoto.example.com/'                    # 随机一句（JSON）
curl 'https://hitokoto.example.com/?c=a'                # 指定分类
curl 'https://hitokoto.example.com/?encode=text'        # 纯文本
curl 'https://hitokoto.example.com/?min_length=10&max_length=20'
curl 'https://hitokoto.example.com/?callback=hitokoto'  # JSONP
curl 'https://hitokoto.example.com/?encode=js&select=%23hitokoto'
```

返回：

```json
{
  "id": 1,
  "uuid": "9818ecda-9cbf-4f2a-9af8-8136ef39cfcd",
  "hitokoto": "与众不同的生活方式很累人呢，因为找不到借口。",
  "type": "a",
  "from": "幸运星",
  "from_who": null,
  "creator": "跳舞的果果",
  "creator_uid": 0,
  "reviewer": 0,
  "commit_from": "web",
  "created_at": "1468605909",
  "length": 22
}
```

出错时返回 `{ "code": 400|404|500, "message": "...", "timestamp": 1795880000000 }`；
设置函数变量 `DEV_ENV=true` 可以让 500 的 `message` 带出原始异常（排查完记得删掉）。

几个容易踩的点：

- **JSONP 的参数是「JSON 字符串」而不是对象**，这是官方 v1 的行为：
  响应形如 `;hitokoto("{\"id\":1,...}");`，前端要 `JSON.parse` 两次（或 `eval` 一次）；
- `encode=text` 不支持 JSONP，带了 `callback` 也会被忽略；
- `charset=gbk` 不支持（边缘运行时只有 UTF-8）；
- `callback` 必须是合法 JS 标识符（`^[A-Za-z_$][\w$.]{0,127}$`），否则 400；
- 所有响应都是 `Cache-Control: no-store`——一言每次都要随机，缓存会毁掉这个语义。

## 数据同步

`.github/workflows/sync-sentences.yml` 每天 **03:17（Asia/Shanghai）** 跑一次，也可手动触发：

1. 下载官方 `categories.json`、`version.json`、`sentences/*.json`；
2. 覆盖 `sentences/`，删掉官方已移除的分类；
3. 重新生成 `sentences/index.json`、`src/sentence-index.js`、`src/data/*.js`；
4. 跑一遍冒烟测试，有变化才提交推送。

本地手动同步：

```bash
npm run sync:sentences      # 下载 + 重建索引
npm run build:index         # 只重建索引（改过 sentences/ 之后）
npm run check:index         # CI 用的漂移检查
```

国内直连 `raw.githubusercontent.com` 可能不稳，可以给 Node 挂代理：

```bash
NODE_USE_ENV_PROXY=1 HTTPS_PROXY=http://127.0.0.1:10809 node scripts/sync-sentences.mjs
```

数据一变，`sentenceIndex.version`（12 位 sha256 前缀）就变，它会出现在
`/health` 和 `X-Hitokoto-Version` 响应头里——上线后 `curl -I` 一眼就能确认这次发布
到底有没有把新数据带上去。

## 平台限制与对应的设计取舍

| ESA 限制项 | 限制 | 这里的处理 |
| --- | --- | --- |
| 代码包大小 | 4 MB（函数单个代码文件） | 句子 gzip+base64 后约 1.4 MB，全包约 1.5 MB；冒烟测试里有一条硬断言守 4 MB |
| CPU 时间 | 100 ms/次（不含 I/O 等待） | 懒解压 + isolate 缓存；首次解压一个分类几毫秒，之后直接读内存 |
| 墙钟时间 | 120 s | 无长任务，正常响应 < 10 ms |
| 网关等待 | 10 s 内无数据即 504 | 同步返回，不流式、不等待业务 I/O |
| 子请求（fetch）数 | 4 个/次 | **一次都不发**，数据全在包里 |
| 开发语言 | JavaScript / TypeScript | 纯 ESM JavaScript，无构建步骤 |

为什么用 gzip + base64 而不是直接内联 JSON：12 个分类的原文 JSON 有 4.3 MB，
直接内联会超 4 MB 上限；gzip 后 1.04 MB，base64 膨胀 33% 到 1.4 MB，仍在预算内，
代价是每次冷启动多一次解压。解压优先走运行时原生的 `DecompressionStream`，
实在没有才回落到 vendored 的 fflate（纯 JS）。

## 从 EdgeOne 版移植过来的差异

| 项目 | Hitokoto-EdgeOne | 本仓库（ESA） |
| --- | --- | --- |
| 入口 | `functions/index.js` 导出 `onRequest(context)` | `src/index.js` 导出 `export default { fetch(request, context, env) }` |
| 环境变量 | `context.env` | **`env` 是 fetch 的第三个参数**（不是第二个，与 Cloudflare Workers 相反） |
| 项目配置 | `edgeone.json` | `esa.jsonc`（`entry` + `edgeFunctionFirst`） |
| 解压 | 只能自带 fflate | 原生 `DecompressionStream`，fflate 兜底 |
| 部署 | Makers 控制台 / `edgeone` CLI | 控制台 GitHub 接入 / `esa-cli` / Actions |
| 本地调试 | `edgeone makers dev` | `esa-cli dev`（默认 18080，本仓库配了 18080） |

## 常见问题

**访问域名返回 404 或「站点未找到」？**
函数绑定的域名必须属于一个已在 ESA **接入并激活**的站点，且该域名要有对应的 DNS 记录；
用路由模式时，路由要写成 `主机名/路径` 的形式（如 `hitokoto.example.com/*`）。

**改了代码或数据，线上没变？**
ESA 的发布单位是「版本」：先 `esa-cli commit` 再 `esa-cli deploy`，或在控制台重新部署；
GitHub 接入的话要确认推送到了生产分支。用 `X-Hitokoto-Version` / `/health` 核对版本号。

**预览域名为什么要 token？**
控制台生成的是公共预览域名，仅供测试，访问需带 token（60 分钟有效）；
正式对外请绑定自定义域名。

**免费版够用吗？**
免费版每月 100 Credits、边缘函数 25 Credits/百万次，约合 400 万次/月；
Credits 用尽会直接停服（不自动转按量付费），生产环境建议升级高级版。

## 参考资料

阿里云 ESA 边缘函数的官方文档入口比较绕（产品叫「边缘安全加速」，功能叫「函数和 Pages」），
完整索引和要点摘录见 **[docs/esa-docs.md](docs/esa-docs.md)**，常用的几个：

- [什么是函数和 Pages](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/what-is-functions-and-pages/)：能力、概念、限制总表
- [边缘函数](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/edge-function)：V8 Isolate、编程模型、限制
- [函数使用](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/function-usage)：边缘函数 / 云函数 / 静态资源的分流与 `edgeFunctionFirst`
- [构建指南（esa.jsonc）](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/build-pages)：`entry`、`assets`、配置优先级
- [esa-cli 命令行工具](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/functions-and-pages-cli-tool)：`init/dev/commit/deploy/domain/route`
- [ESA CLI 源码与完整命令](https://github.com/aliyun/alibabacloud-esa-cli)
- [RuntimeAPI 手册](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/runtimeapi-manual)：支持哪些 Web/Node API
- [边缘函数 API 文档](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/api-documentation)：Fetch / Stream / Cache / KV / HTMLStream
- [函数变量](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/function-variable)：`env` 读取方式（注意第三个参数）
- [域名配置](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/trigger)：域名绑定 vs 路由、旁路模式
- [导入 GitHub 仓库创建 Pages](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/connect-pages-to-github)
- [函数和 Pages 计费](https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/functions-and-pages-billing)

## 许可与数据来源

代码以 **AGPL-3.0** 授权（与上游 Hitokoto-EdgeOne 一致）。修改后对外提供服务时，
需要按 AGPL 公开你的修改。

句子数据版权不归本项目所有，来自
[hitokoto-osc/sentences-bundle](https://github.com/hitokoto-osc/sentences-bundle)；
如果你是某句的原作者并希望移除，请联系 [hitokoto-osc](https://github.com/hitokoto-osc)。
fflate 以 MIT 授权，见 `src/vendor/fflate.LICENSE`。
