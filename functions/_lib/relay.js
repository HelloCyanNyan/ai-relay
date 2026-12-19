/**
 * ─────────────────────────────────────────────────────────────
 *  AI 中转站 · URL 代理 (Cloudflare Pages Functions)
 * ─────────────────────────────────────────────────────────────
 *  用法：
 *      <部署域名>/?url=<目标URL>
 *  例：
 *      https://你的域名/?url=https://token.sensenova.cn/xxx
 *
 *  机制：
 *    - 从 ?url= 取出目标地址
 *    - 校验目标地址是合法 URL
 *    - 方法 / 头 / body 原样透传，响应（含流式）原样回传
 *
 *  导出：CORS_HEADERS / jsonError / onRequest 系列入口
 *        （可直接作为 Pages Function 使用）
 * ─────────────────────────────────────────────────────────────
 */

export const CORS_HEADERS = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, HEAD, POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Authorization, Content-Type, Accept, X-Requested-With',
  'Access-Control-Max-Age': '86400',
};

function jsonError(message, status = 400) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { 'Content-Type': 'application/json', ...CORS_HEADERS },
  });
}

/**
 * 核心代理：按 ?url= 转发请求。
 * @param {Request} request
 * @param {string} targetUrl 已校验过的目标 URL
 */
async function proxyRequest(request, targetUrl) {
  // 头原样透传，去掉 hop-by-hop 头
  const headers = new Headers(request.headers);
  headers.delete('host');
  headers.delete('content-length');

  const hasBody = request.method !== 'GET' && request.method !== 'HEAD';

  const proxyReq = new Request(targetUrl, {
    method: request.method,
    headers,
    body: hasBody ? request.body : null,
    redirect: 'follow',
    ...(hasBody ? { duplex: 'half' } : {}),
  });

  try {
    const upstreamResponse = await fetch(proxyReq);

    const responseHeaders = new Headers(upstreamResponse.headers);
    responseHeaders.delete('transfer-encoding');
    Object.entries(CORS_HEADERS).forEach(([k, v]) => {
      responseHeaders.set(k, v);
    });

    return new Response(upstreamResponse.body, {
      status: upstreamResponse.status,
      statusText: upstreamResponse.statusText,
      headers: responseHeaders,
    });
  } catch (err) {
    return jsonError('Proxy upstream fetch failed: ' + (err && err.message ? err.message : err), 502);
  }
}

/** Pages Function 入口：所有路径统一处理 */
export async function onRequest(context) {
  const { request } = context;

  // 1. 浏览器 CORS 预检
  if (request.method === 'OPTIONS') {
    return new Response(null, { headers: CORS_HEADERS });
  }

  // 2. 提取 ?url= 参数
  const incomingUrl = new URL(request.url);
  const targetUrl = incomingUrl.searchParams.get('url');

  if (!targetUrl) {
    return jsonError('Missing ?url= parameter', 400);
  }

  // 3. 校验目标是合法 URL
  try {
    new URL(targetUrl);
  } catch {
    return jsonError('Invalid target URL', 400);
  }

  // 4-5. 转发并透传响应
  return proxyRequest(request, targetUrl);
}

/* ── 标准入口别名 ── */
export const onRequestGet = (context) => onRequest(context);
export const onRequestHead = (context) => onRequest(context);
export const onRequestPost = (context) => onRequest(context);
