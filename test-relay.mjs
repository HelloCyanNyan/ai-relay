/**
 * 本地自测：验证 Pages Functions 的核心转发逻辑（无需部署）。
 * 运行：node test-relay.mjs
 * 说明：不真实调用上游，而是 mock 全局 fetch，检查 URL 拼接、头处理与错误分支。
 */

import { handleRelay, handlePreflight, parseAuth, resolveUpstream, CORS_HEADERS, DOMAIN_MAP } from './functions/_lib/relay.js';
import assert from 'node:assert/strict';

const calls = [];
globalThis.fetch = async (url, init) => {
  calls.push({ url, init });
  return new Response('{"ok":true}', {
    status: 200,
    headers: { 'content-type': 'application/json', 'content-length': '11', 'x-test': '1' },
  });
};

function req(path, auth, init = {}) {
  const headers = new Headers(init.headers || {});
  if (auth) headers.set('Authorization', 'Bearer ' + auth);
  return new Request('https://relay.example.com' + path, {
    method: init.method || 'GET',
    headers,
    body: init.body,
  });
}

// 1) parseAuth
assert.deepEqual(parseAuth(req('/v1/models', 'sk-abc@openai.com')), { realKey: 'sk-abc', target: 'openai.com' });
assert.deepEqual(parseAuth(req('/v1/models', 'sk-abc')), { realKey: 'sk-abc', target: '' });

// 2) resolveUpstream
assert.equal(resolveUpstream('openai.com'), 'https://api.openai.com');
assert.equal(resolveUpstream('api.deepseek.com'), 'https://api.deepseek.com');
assert.equal(resolveUpstream('https://x.com/v1/'), 'https://x.com/v1');
assert.equal(resolveUpstream('unknown.xyz'), 'https://unknown.xyz');
assert.equal(resolveUpstream(''), null);
assert.equal(resolveUpstream('no-dot'), null);

// 3) 正常转发：路径透传 + 真实 Key 注入
calls.length = 0;
let res = await handleRelay(req('/v1/chat/completions?x=1', 'sk-real@openai.com', {
  method: 'POST', body: '{"model":"gpt-4o"}',
  headers: { 'content-type': 'application/json', 'cf-connecting-ip': '1.2.3.4', 'accept-encoding': 'gzip' },
}));
assert.equal(res.status, 200);
assert.equal(calls[0].url, 'https://api.openai.com/v1/chat/completions?x=1');
assert.equal(calls[0].init.headers.get('Authorization'), 'Bearer sk-real');
assert.equal(calls[0].init.headers.get('x-api-key'), 'sk-real');
assert.equal(calls[0].init.headers.get('cf-connecting-ip'), null);
assert.equal(calls[0].init.headers.get('accept-encoding'), null);
assert.ok(calls[0].init.body instanceof ArrayBuffer); // 请求体被完整透传
assert.equal(new TextDecoder().decode(calls[0].init.body), '{"model":"gpt-4o"}');
assert.equal(res.headers.get('content-length'), null);
assert.equal(res.headers.get('x-test'), '1');
assert.equal(res.headers.get('Access-Control-Allow-Origin'), '*');

// 4) 根路径：直接命中基地址
calls.length = 0;
res = await handleRelay(req('/', 'sk-real@https://api.moonshot.cn/v1'));
assert.equal(calls[0].url, 'https://api.moonshot.cn/v1');
assert.equal(res.status, 200);

// 5) 路径去重：基地址已含 /v1/chat/completions
calls.length = 0;
await handleRelay(req('/v1/chat/completions', 'sk-real@https://api.x.com/v1/chat/completions'));
assert.equal(calls[0].url, 'https://api.x.com/v1/chat/completions');

// 6) 错误分支
res = await handleRelay(req('/v1/models', ''));
assert.equal(res.status, 401);
res = await handleRelay(req('/v1/models', 'sk-real'));
assert.equal(res.status, 400);
res = await handleRelay(req('/v1/models', 'sk-real@nodot'));
assert.equal(res.status, 400);

// 7) 预检
res = handlePreflight();
assert.equal(res.status, 204);
assert.equal(res.headers.get('Access-Control-Allow-Methods'), CORS_HEADERS['Access-Control-Allow-Methods']);

// 8) 上游失败
globalThis.fetch = async () => { throw new Error('boom'); };
res = await handleRelay(req('/v1/models', 'sk-real@openai.com'));
assert.equal(res.status, 502);

// 9) 映射表完整性
assert.ok(Object.keys(DOMAIN_MAP).length > 20);
assert.equal(resolveUpstream('siliconflow.cn'), 'https://api.siliconflow.cn');

console.log('✅ 全部测试通过');
console.log('   - 转发、鉴权、路径拼接、去重、错误分支、预检、头处理均正常');
