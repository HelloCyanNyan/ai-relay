// 全局中间件：任何路径都进 ?url= 白名单代理。
import { onRequest as proxy } from './_lib/relay.js';

export const onRequest = (context) => proxy(context);
