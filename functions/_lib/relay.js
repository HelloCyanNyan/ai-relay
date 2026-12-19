/**
 * ─────────────────────────────────────────────────────────────
 *  AI 中转站 · 核心转发逻辑 (Cloudflare Pages Functions)
 * ─────────────────────────────────────────────────────────────
 *  机制：客户端把「目标站点」藏在 API Key 里，格式为
 *      <你的真实 API Key>@<目标站点>
 *  中转站只解析并替换 Authorization 里的真实 Key，其余部分原样透传
 *  （路径 / 查询参数 / 请求体 / 思考配置 / 流式 SSE 全部照常）。
 *
 *  导出：
 *    - DOMAIN_MAP / CORS_HEADERS       配置与常量
 *    - resolveUpstream(target)         域名 → API 基地址
 *    - parseAuth(request)              → { realKey, target }
 *    - handlePreflight()               204 CORS 预检响应
 *    - handleRelay(request)            核心转发
 *    - onRequest / onRequestGet / ...  直接作为 Pages Function 入口
 *    - relayOrNext(context)            middleware 版分发
 * ─────────────────────────────────────────────────────────────
 */

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, POST, PUT, PATCH, DELETE, OPTIONS',
  'Access-Control-Allow-Headers': '*',
  'Access-Control-Expose-Headers': '*',
  'Access-Control-Max-Age': '86400',
};

// 常见域名 → API 基地址。可按需自行增删。
export const DOMAIN_MAP = {
  // OpenAI
  'openai.com': 'https://api.openai.com',
  'api.openai.com': 'https://api.openai.com',
  // Anthropic / Claude
  'anthropic.com': 'https://api.anthropic.com',
  'api.anthropic.com': 'https://api.anthropic.com',
  // DeepSeek
  'deepseek.com': 'https://api.deepseek.com',
  'api.deepseek.com': 'https://api.deepseek.com',
  // Moonshot / Kimi
  'moonshot.cn': 'https://api.moonshot.cn',
  'api.moonshot.cn': 'https://api.moonshot.cn',
  // Groq
  'groq.com': 'https://api.groq.com',
  'api.groq.com': 'https://api.groq.com',
  // Mistral
  'mistral.ai': 'https://api.mistral.ai',
  'api.mistral.ai': 'https://api.mistral.ai',
  // OpenRouter
  'openrouter.ai': 'https://openrouter.ai',
  'api.openrouter.ai': 'https://openrouter.ai',
  // SiliconFlow 硅基流动
  'siliconflow.cn': 'https://api.siliconflow.cn',
  'api.siliconflow.cn': 'https://api.siliconflow.cn',
  // 智谱 GLM
  'bigmodel.cn': 'https://open.bigmodel.cn',
  'open.bigmodel.cn': 'https://open.bigmodel.cn',
  'zhipuai.cn': 'https://open.bigmodel.cn',
  'z.ai': 'https://api.z.ai',
  'api.z.ai': 'https://api.z.ai',
  // 阿里云百炼 / Qwen
  'dashscope.aliyuncs.com': 'https://dashscope.aliyuncs.com',
  'aliyun.com': 'https://dashscope.aliyuncs.com',
  'qwen.ai': 'https://dashscope.aliyuncs.com',
  // 火山方舟 Ark
  'volces.com': 'https://ark.cn-beijing.volces.com',
  'ark.cn-beijing.volces.com': 'https://ark.cn-beijing.volces.com',
  // 百度千帆
  'qianfan.baidubce.com': 'https://qianfan.baidubce.com',
  // 讯飞星火
  'spark.xfyun.cn': 'https://spark-api-open.xf-yun.com',
  // 零一万物
  'lingyiwanwu.com': 'https://api.lingyiwanwu.com',
  'api.lingyiwanwu.com': 'https://api.lingyiwanwu.com',
  // MiniMax
  'minimax.chat': 'https://api.minimax.chat',
  'api.minimax.chat': 'https://api.minimax.chat',
  // Google Gemini
  'gemini.google.com': 'https://generativelanguage.googleapis.com',
  'google.com': 'https://generativelanguage.googleapis.com',
  // 腾讯混元
  'hunyuan.tencent.com': 'https://api.hunyuan.cloud.tencent.com',
};

// 上游响应中不拷贝的头（交由运行时重新处理）
const DROP_RESPONSE_HEADERS = new Set([
  'content-length', 'content-encoding', 'connection', 'transfer-encoding',
  'keep-alive', 'upgrade', 'proxy-authenticate', 'proxy-authorization',
]);

// 客户端请求中不转发给上游的头
const DROP_REQUEST_HEADERS = [
  'host', 'content-length', 'connection', 'authorization',
  'cf-connecting-ip', 'cf-ipcountry', 'cf-ray', 'cf-visitor', 'cf-worker',
  'cf-cache-status', 'cf-request-id', 'cf-ray-id',
  'x-forwarded-for', 'x-forwarded-proto', 'x-real-ip',
  'transfer-encoding', 'keep-alive', 'upgrade', 'proxy-connection',
  'accept-encoding',
];

function isDroppedRequestHeader(name) {
  const lower = name.toLowerCase();
  if (DROP_REQUEST_HEADERS.includes(lower)) return true;
  return lower.startsWith('cf-');
}

/** 把「@ 后面的目标」解析成上游基地址 */
export function resolveUpstream(target) {
  target = (target || '').trim();
  if (!target) return null;
  if (/^https?:\/\//i.test(target)) {
    return target.replace(/\/+$/, '');
  }
  const key = target.toLowerCase().replace(/\/+$/, '');
  if (DOMAIN_MAP[key]) return DOMAIN_MAP[key];
  if (target.includes('.')) {
    return 'https://' + target.replace(/\/+$/, '');
  }
  return null;
}

export function jsonError(message, status) {
  return new Response(JSON.stringify({
    error: { message, type: 'relay_error', code: 'bad_target' },
  }), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      ...CORS_HEADERS,
    },
  });
}

/** 解析 Authorization（兼容 x-api-key），返回 { realKey, target } */
export function parseAuth(request) {
  let raw = request.headers.get('Authorization') || '';
  if (!raw) raw = request.headers.get('x-api-key') || '';
  let token = raw;
  if (token.startsWith('Bearer ')) token = token.slice(7).trim();
  const idx = token.indexOf('@');
  if (idx === -1) return { realKey: token.trim(), target: '' };
  return {
    realKey: token.slice(0, idx).trim(),
    target: token.slice(idx + 1).trim(),
  };
}

export function handlePreflight() {
  return new Response(null, { status: 204, headers: CORS_HEADERS });
}

/** 核心：转发一次请求到上游 */
export async function handleRelay(request) {
  const url = new URL(request.url);
  const { realKey, target } = parseAuth(request);

  if (!realKey) {
    return jsonError('未提供 API Key，请在 Authorization 中携带 Bearer <真实Key>@<目标站点>', 401);
  }
  if (!target) {
    return jsonError('目标站点缺失：API Key 需用 @ 拼接目标，例如 sk-xxxx@openai.com', 400);
  }

  const upstreamBase = resolveUpstream(target);
  if (!upstreamBase) {
    return jsonError(`无法解析目标站点 "${target}"`, 400);
  }

  // 拼接上游地址：根路径直接用目标基地址；已包含路径时自动去重。
  let upstreamUrl;
  if (url.pathname === '/' || url.pathname === '') {
    upstreamUrl = upstreamBase + url.search;
  } else if (upstreamBase.endsWith(url.pathname)) {
    upstreamUrl = upstreamBase + url.search;
  } else {
    upstreamUrl = upstreamBase + url.pathname + url.search;
  }

  // 复制除黑名单外的请求头
  const fwdHeaders = new Headers();
  request.headers.forEach((value, name) => {
    if (!isDroppedRequestHeader(name)) {
      try { fwdHeaders.set(name, value); } catch (e) { /* 忽略非法头 */ }
    }
  });

  // 注入真实 Key（OpenAI 兼容用 Bearer，Anthropic 原生也补一个 x-api-key）
  fwdHeaders.set('Authorization', 'Bearer ' + realKey);
  fwdHeaders.set('x-api-key', realKey);

  let body;
  if (request.method !== 'GET' && request.method !== 'HEAD') {
    body = await request.arrayBuffer();
  }

  let upstream;
  try {
    upstream = await fetch(upstreamUrl, {
      method: request.method,
      headers: fwdHeaders,
      body,
      redirect: 'manual',
    });
  } catch (e) {
    return jsonError('上游请求失败: ' + (e && e.message ? e.message : e), 502);
  }

  const respHeaders = new Headers(CORS_HEADERS);
  upstream.headers.forEach((value, name) => {
    const lower = name.toLowerCase();
    if (!DROP_RESPONSE_HEADERS.has(lower)) {
      try { respHeaders.set(name, value); } catch (e) { /* 忽略 */ }
    }
  });

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: respHeaders,
  });
}

/** 中间件版分发：OPTIONS → 预检；带 @ 目标的 Key → 中转；否则放行给静态资源/其它函数 */
export async function relayOrNext(context) {
  if (context.request.method === 'OPTIONS') return handlePreflight();

  const { realKey, target } = parseAuth(context.request);
  if (realKey && target) {
    return handleRelay(context.request);
  }
  if (context.next) return context.next();

  const { env } = context;
  if (env && env.ASSETS && typeof env.ASSETS.fetch === 'function') {
    return env.ASSETS.fetch(context.request);
  }
  return jsonError('缺少 Authorization，或 API Key 未按 <真实Key>@<目标站点> 格式提供', 400);
}

/* ── Pages Function 标准入口（可直接被 functions/*.js 复用） ── */

export const onRequest = (context) => relayOrNext(context);
export const onRequestGet = (context) => relayOrNext(context);
export const onRequestPost = (context) => relayOrNext(context);
export const onRequestPut = (context) => relayOrNext(context);
export const onRequestPatch = (context) => relayOrNext(context);
export const onRequestDelete = (context) => relayOrNext(context);
