# AI 中转站 · 白名单 URL 代理

Cloudflare **Pages + Pages Functions**。用 `?url=` 指定目标地址，方法 / 请求头 / 请求体原样透传，响应（含流式）原样回传。

## 工作原理

请求中转站时，在 URL 上附带目标地址：

```
GET https://<你的部署域名>/?url=<目标URL>
```

透视一下，中转站只做三件事：

1. 从 `?url=` 取出目标地址；
2. 校验目标 **hostname** 是否在 `ALLOWED_HOSTS` 白名单内（防止变成任意 URL 的开放代理）；
3. 把 **方法 / 请求头 / 请求体** 原样透传给上游，再把响应（含流式 SSE）原样回传。

## 使用示例

```bash
# 直接把目标 URL 放进 ?url=（记得 URL 编码）
curl "https://<你的部署域名>/?url=https%3A%2F%2Ftoken.sensenova.cn%2Fv1%2Fchat" \
  -H "Authorization: Bearer <真实Key>" \
  -H "Content-Type: application/json" \
  -d '{"model":"xxx","messages":[]}'
```

- 请求头（含鉴权头）照常携带，中转站原样透传；
- `GET / HEAD / POST` 均支持，另有 `OPTIONS` 预检（CORS）。

## 白名单

`functions/_lib/relay.js` 的 `ALLOWED_HOSTS`：

```
token.sensenova.cn
developer.amd.com.cn
```

命中不到的目标一律 `403 Target host not allowed`。想加更多目标，改这个数组即可。

## 目录结构

```
.
├── wrangler.toml                    # pages_build_output_dir = "public"
├── package.json
├── _routes.json                     # 所有路由进入 Functions
├── public/
│   └── index.html                   # 说明页（静态资源）
├── functions/
│   ├── _lib/relay.js                # 核心逻辑：CORS / 白名单 / 转发
│   ├── _middleware.js               # 全局中间件：任意路径都进代理
│   ├── index.js                     # /
│   ├── api.js  api/index.js         # /api、/api/
│   ├── v1.js                        # /v1
│   └── v1/chat/completions.js       # /v1/chat/completions
└── test-relay.mjs                   # 本地自测（node test-relay.mjs）
```

> 所有入口最终都调用 `functions/_lib/relay.js` 的 `onRequest`，逻辑只有一份；
> 具体路径文件只是显式入口，便于按需扩展。

## 错误返回

| 情况 | 状态码 | body |
|---|---|---|
| 缺少 `?url=` | 400 | `{"error":"Missing ?url= parameter"}` |
| `?url=` 无法解析成 URL | 400 | `{"error":"Invalid target URL"}` |
| 目标域名不在白名单 | 403 | `{"error":"Target host not allowed"}` |
| 上游请求失败 | 502 | `{"error":"Proxy upstream fetch failed: ..."}` |

## 部署

### 方式一：Wrangler（推荐）

```bash
npm run dev      # 本地预览（wrangler pages dev）
npm run deploy   # 部署到 Cloudflare Pages
```

### 方式二：Cloudflare 控制台

把本仓库连为 Pages 项目：

- **构建命令**：留空
- **构建输出目录**：`public`

## 验证

```bash
curl "https://<你的部署域名>/?url=https%3A%2F%2Ftoken.sensenova.cn%2Fv1%2Fmodels" \
  -H "Authorization: Bearer <真实Key>"
```

能返回上游响应，说明中转链路正常。
