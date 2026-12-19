/**
 * 本地自测：验证 ?url= 白名单代理逻辑（无需部署）。
 * 运行：node test-relay.mjs
 * 不真实调用上游，mock 全局 fetch 检查参数解析、白名单、透传与错误分支。
 */

import { onRequest, ALLOWED_HOSTS, CORS_HEADERS } from './functions/_lib/relay.js';
import assert from 'node:assert/strict';

const calls = [];
globalThis.fetch = async (req) => {
  calls.push(req);
  return new Response('{"ok":true}', {
    status: 200,
    headers: { 'content-type': 'application/json', 'transfer-encoding': 'chunked', 'x-test': '1' },
  });
};

const ctx = (url, init = {}) => ({
  request: new Request(url, init),
});

// 1) OPTIONS 预检
let res = await onRequest(ctx('https://relay.example.com/', { method: 'OPTIONS' }));
assert.equal(res.status, 200);
assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');
assert.equal(res.headers.get('Access-Control-Allow-Methods'), CORS_HEADERS['Access-Control-Allow-Methods']);

// 2) 缺少 ?url=
res = await onRequest(ctx('https://relay.example.com/'));
assert.equal(res.status, 400);
assert.equal((await res.json()).error, 'Missing ?url= parameter');

// 3) 非法 URL
res = await onRequest(ctx('https://relay.example.com/?url=not-a-url'));
assert.equal(res.status, 400);
assert.equal((await res.json()).error, 'Invalid target URL');

// 4) 白名单之外 → 403
res = await onRequest(ctx('https://relay.example.com/?url=https://evil.com/x'));
assert.equal(res.status, 403);
assert.equal((await res.json()).error, 'Target host not allowed');

// 5) 白名单内 → 正常转发，方法/头/body 透传
calls.length = 0;
res = await onRequest(ctx(
  'https://relay.example.com/?url=' + encodeURIComponent('https://token.sensenova.cn/v1/chat'),
  {
    method: 'POST',
    body: '{"hello":"world"}',
    headers: { 'content-type': 'application/json', authorization: 'Bearer abc', 'x-custom': '1' },
  }
));
assert.equal(res.status, 200);
assert.equal(calls.length, 1);
const req = calls[0];
assert.equal(req.url, 'https://token.sensenova.cn/v1/chat');
assert.equal(req.method, 'POST');
const h = req.headers;
assert.equal(h.get('authorization'), 'Bearer abc');
assert.equal(h.get('x-custom'), '1');
assert.equal(h.get('host'), null);
assert.equal(h.get('content-length'), null);
assert.equal(new TextDecoder().decode(await req.arrayBuffer()), '{"hello":"world"}');

// 6) 响应头：去掉 transfer-encoding，补 CORS，保留其它
assert.equal(res.headers.get('transfer-encoding'), null);
assert.equal(res.headers.get('x-test'), '1');
assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');

// 7) GET 不带 body
calls.length = 0;
await onRequest(ctx('https://relay.example.com/?url=' + encodeURIComponent('https://developer.amd.com.cn/a')));
assert.equal(calls[0].method, 'GET');
assert.equal(calls[0].body, null);

// 8) 上游失败 → 502
globalThis.fetch = async () => { throw new Error('boom'); };
res = await onRequest(ctx('https://relay.example.com/?url=' + encodeURIComponent('https://token.sensenova.cn/x')));
assert.equal(res.status, 502);
assert.ok((await res.json()).error.includes('Proxy upstream fetch failed'));

// 9) 白名单内容
assert.deepEqual(ALLOWED_HOSTS, ['token.sensenova.cn', 'developer.amd.com.cn']);

console.log('✅ 全部测试通过');
console.log('   - ?url= 解析 / 白名单校验 / 方法头body透传 / 响应透传 / 错误分支 / 预检 均正常');
