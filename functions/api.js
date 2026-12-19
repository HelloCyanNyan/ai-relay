// /api → 给习惯 /api 前缀的客户端一个入口，同样走中转。
import { relayOrNext } from './_lib/relay.js';

export const onRequest = (context) => relayOrNext(context);
