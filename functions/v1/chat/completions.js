// /v1/chat/completions → 同样走 ?url= 白名单代理。
import { onRequest as proxy } from '../../_lib/relay.js';

export const onRequest = (context) => proxy(context);
