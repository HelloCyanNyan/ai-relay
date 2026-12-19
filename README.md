# AI 中转站 · OpenAI 兼容协议反向转发

Cloudflare **Pages + Pages Functions** 版。把「目标站点」藏在 API Key 里，其余请求（路径 / 参数 / 请求体 / 思考配置 / 流式 SSE）原样透传。

## 工作原理

客户端把目标站点用 `@` 附加到真实 API Key 后面：

```
Authorization: Bearer <你的真实API Key>@<目标站点>
```

例如：

```
sk-xxxxx@openai.com          → https://api.openai.com
sk-xxxxx@api.deepseek.com    → https://api.deepseek.com
sk-xxxxx@https://xxx/v1      → 直接使用该完整基地址（可带路径前缀）
```

中转站只做两件事：

1. 从 `Authorization` 中拆出真实 Key 与目标站点；
2. 把请求转发到目标站点对应 API 地址，响应原样回传。

## 目录结构

```
.
├── wrangler.toml                    # Pages 配置（pages_build_output_dir = public）
├── package.json
├── _routes.json                     # 所有路由进入 Functions
├── public/
│   └── index.html                   # 说明页（静态资源）
├── functions/
│   ├── _lib/relay.js                # 核心转发逻辑（DOMAIN_MAP、relay、鉴权解析）
│   ├── _middleware.js               # 全局中间件：拦截带 Authorization 的请求
│   ├── index.js                     # /
│   ├── api.js                       # /api
│   ├── api/index.js                 # /api/
│   ├── v1.js                        # /v1
│   └── v1/chat/completions.js       # /v1/chat/completions
└── test-relay.mjs                   # 本地自测（node test-relay.mjs）
```

> 说明：Pages Functions 文件路由只能匹配固定段数。为了让任意深度的路径（`/v1/models`、`/v1/embeddings` 等）都能走中转，
> `functions/_middleware.js` 会对**所有**请求先过一遍：带 `Authorization` 且含 `@` 目标的请求直接在中转核心处理，
> 其它请求再交回静态资源 / 其它函数。上面的具体路由文件是显式入口，便于按需扩展。

## 部署

### 方式一：Wrangler（推荐）

```bash
npm run dev      # 本地预览（wrangler pages dev）
npm run deploy   # 部署到 Cloudflare Pages
```

### 方式二：Cloudflare 控制台

将本仓库连接为 Pages 项目：

- **构建命令**：留空
- **构建输出目录**：`public`

### 方式三：直接上传

上传 `public/` 目录，并在同一项目下上传 `functions/`（Pages 控制台支持 Functions 目录）。

## 内置目标站点映射

`functions/_lib/relay.js` 的 `DOMAIN_MAP` 内置了：

`openai.com`、`anthropic.com`、`deepseek.com`、`moonshot.cn`、`groq.com`、`mistral.ai`、`openrouter.ai`、
`siliconflow.cn`、`bigmodel.cn`、`z.ai`、`dashscope.aliyuncs.com`、`volces.com`、`qianfan.baidubce.com`、
`spark.xfyun.cn`、`lingyiwanwu.com`、`minimax.chat`、`gemini.google.com`、`hunyuan.tencent.com`

想加更多站点，改这个映射表即可。

## 验证

```bash
curl https://<你的部署域名>/v1/models \
  -H "Authorization: Bearer sk-<真实Key>@openai.com"
```

能返回模型列表，说明中转链路正常。
