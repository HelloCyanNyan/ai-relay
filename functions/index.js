// 根路径 "/"：?url= 白名单代理入口。
import { onRequest as proxy } from './_lib/relay.js';

export const onRequest = (context) => proxy(context);
