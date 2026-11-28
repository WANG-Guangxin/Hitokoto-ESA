# 阿里云 ESA 函数开发文档索引

阿里云这套文档不太好找，原因是两个改名叠在一起：

1. 产品名是「**边缘安全加速 ESA**」（英文 Edge Security Acceleration），文档挂在
   `help.aliyun.com/zh/edge-security-acceleration/`，不是 `esa` 这种直观路径；
2. 功能以前叫「**边缘函数**」，2025 年升级成「**函数和 Pages**」（Functions & Pages），
   搜索「ESA 边缘函数」会落到旧页面或 404。

下面按「要干什么」排，全部是 2026-11 实测可访问的链接。

## 一、先看这几篇

| 文档 | 链接 | 为什么看 |
| --- | --- | --- |
| 什么是函数和 Pages | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/what-is-functions-and-pages/> | 能力总览、基本概念、**限制总表**（代码包/CPU/超时/子请求） |
| 边缘函数 | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/edge-function> | V8 Isolate、编程模型（`export default { fetch }`）、限制 |
| 函数使用（运行时选择） | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/function-usage> | 边缘函数 / Region 计算（云函数）/ 静态资源怎么分流、`edgeFunctionFirst` |
| 构建指南（esa.jsonc） | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/build-pages> | `entry`、`assets`、`notFoundStrategy`、配置优先级 |
| esa-cli 命令行工具 | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/functions-and-pages-cli-tool> | `init/dev/commit/deploy/domain/route` 全流程 |
| RuntimeAPI 手册 | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/runtimeapi-manual> | 运行时到底支持哪些 Web/Node API |
| 边缘函数 API 文档 | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/api-documentation> | Fetch / Stream / HTMLStream / Cache / KV 分册入口 |
| 函数变量 | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/function-variable> | `env` 怎么读（**注意是 fetch 的第三个参数**） |

## 二、部署相关

| 文档 | 链接 |
| --- | --- |
| 快速入门 | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/functions-and-pages-quick-start> |
| 通过模板创建 Pages | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/create-pages-from-a-template> |
| 导入 GitHub 仓库创建 Pages | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/connect-pages-to-github> |
| 通过 esa-cli 创建 Pages | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/create-pages-by-cli> |
| 域名配置（域名绑定 / 路由 / 旁路） | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/trigger> |
| 函数路由（按 URL 转发给函数） | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/function-routing> |
| 计费（Credits / 配额） | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/functions-and-pages-billing> |
| 可观测性指标 | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/fuctions-and-pages-indicator> |
| 常见报错排查 | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/edge-function-er-common-error-reporting-problems> |

## 三、写代码时会用到的能力

| 能力 | 文档 |
| --- | --- |
| 读静态资源（`env.Assets.fetch()`） | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/access-assets-using-edge-functions> |
| 取客户端信息（`request.info`：IP、地区等） | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/use-edge-functions-to-obtain-client-information> |
| 云函数（容器运行时，Node.js 20，最长 300 s） | <https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/cloud-function> |
| ESA CLI 源码 / 完整命令 / 配置字段 | <https://github.com/aliyun/alibabacloud-esa-cli>（`docs/Config_zh_CN.md`、`docs/Commands_zh_CN.md`） |

## 四、关键事实速查

### 编程模型

```js
export default {
  async fetch(request, context, env) {
    // env 是第三个参数！Cloudflare Workers 是第二个，别照抄
    return new Response("hello", { headers: { "content-type": "text/plain" } });
  },
};
```

- 支持 JavaScript（ES6）与 TypeScript，Web 标准的 `Request` / `Response`；
- 也可以 `import { env } from "alibaba:workers"`，在模块顶层读变量；
- 本地调试 `esa-cli dev`（默认端口 18080，可 `--port`），会打包入口文件；
- 全局作用域适合放「冷启动初始化 + 复用」的东西（比如内存缓存），
  同一个 isolate 上的请求会复用模块状态。

### 限制（免费版/高级版一致，来自官方限制表）

| 限制项 | 值 |
| --- | --- |
| 代码包大小 | 4 MB（单个函数代码文件） |
| CPU 时间 | 100 ms/次（不含 I/O 等待） |
| 墙钟时间 | 120 s |
| 网关等待 | 10 s 内无数据返回 → 504 |
| 子请求（fetch） | 4 个/次 |
| 语言 | JavaScript（ES6）/ TypeScript |

Pages 侧另有：文件数 2000、单文件 25 MB、整包 1024 MB。

### esa.jsonc 字段

| 字段 | 说明 |
| --- | --- |
| `name` | 目标项目名；不存在则按此名创建 |
| `description` | 可选 |
| `entry` | 边缘函数入口文件，如 `./src/index.js`。**只配 entry 就是纯函数应用** |
| `assets.directory` | 静态资源目录（每个项目只支持一组） |
| `assets.notFoundStrategy` | `singlePageApplication` \| `404Page` |
| `edgeFunctionFirst` | `true` 或 glob 数组（`/api/*`、`!/api/docs/*`）：哪些请求先走边缘函数 |
| `buildCommand` / `installCommand` | **只在控制台接 GitHub 时生效**，CLI 不读 |
| `dev.port` / `dev.localUpstream` | 本地调试端口 / 上游代理 |

配置文件优先级高于控制台：仓库里存在 `esa.jsonc` 时，控制台里这几项会被覆盖。

### CLI 常用命令

```bash
npm i -g esa-cli            # 同时提供 esa 和 esa-cli 两个命令
esa-cli login               # AK/SK；也认 ESA_ACCESS_KEY_ID / ALIBABA_CLOUD_* 环境变量
esa-cli init my-app         # 从模板建项目
esa-cli dev [--port 18080]  # 本地调试（不改线上）
esa-cli commit              # 生成版本（不部署）
esa-cli deploy [--environment staging] [--no-preview]
esa-cli deployments list
esa-cli project list / delete <name>
esa-cli site list
esa-cli domain add|list|delete <domain>
esa-cli route add|list|delete [route] [site]
esa-cli env list|set|delete        # 明文变量
esa-cli secret put|bulk            # 加密变量
```

部署单位是「版本」：`commit` 生成版本，`deploy` 把版本发到生产/测试环境，
也支持 `deploy --versions v1:80,v2:20` 做灰度。域名必须是**已接入并激活**的 ESA 站点下的域名；
同一域名同时有域名绑定和路由时，**路由优先**。

### 运行时 API 支持情况（RuntimeAPI 手册摘要）

- **Web**：Streams 全家桶（含 `CompressionStream` / `DecompressionStream`）、
  `TextEncoder` / `TextDecoder` / `atob` / `btoa`、Web Crypto、`setTimeout` / `setInterval`、
  `console.log` / `console.alert`、`URL` / `URLPattern`、Fetch、WebAssembly；
- **Node**：`Buffer`、`crypto`、`path`、`process.env` / `process.nextTick`、`stream`、
  `StringDecoder`、`util`、`assert`、`AsyncLocalStorage`；
- **ESA 专有**：Cache API、KV（`EdgeKV`）、HTMLStream。

`console.alert` 会把日志真正输出到日志服务（`console.log` 只在调试环境可见），
线上排查记得用 `alert`。

### 当前项目为什么要这么写

- **数据内置**：ESA 单次执行只允许 4 个 `fetch` 子请求，而且回源会增加延迟和
  流量成本；一言只需要「读本地数据 + 随机」，所以把句子 gzip+base64 打进包里；
- **4 MB 上限**：原始 JSON 4.3 MB 塞不进去，gzip 后 1.04 MB，base64 后约 1.4 MB；
- **100 ms CPU**：所以按分类懒解压（只解压命中的那一类）、解压结果放模块级 Map，
  并且用长度直方图先决定分类，避免「全解压再挑」；
- **原生解压**：`DecompressionStream` 在支持清单里，优先用它；fflate 只作为兜底。

## 五、找文档/抓文档的技巧

- 阿里云给 AI 准备了 **llms.txt**：
  - 全站产品索引 <https://help.aliyun.com/zh/llms.txt>
  - ESA 单产品目录 <https://help.aliyun.com/zh/document_detail/2854685.html/llms.txt>
    （每条都是「标题 + `.md` 链接」，非常适合脚本抓）；
- 任意文档页把路径结尾加 `.md` 就返回**原始 Markdown**，例如
  `.../user-guide/build-pages.md`，比解析 HTML 页面省事得多；
- 别用 `www.aliyun.com/product/esa` 那条线找文档，产品页和帮助中心是两个系统；
- 搜索「ESA 边缘函数」容易命中 2025 年之前的旧文档，认准 `函数和 Pages`。
