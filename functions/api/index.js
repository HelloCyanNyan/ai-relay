// /api 或 /api/ → 给习惯 /api 前缀的客户端入口，走中转。
import { relayOrNext } from '../_lib/relay.js';

export const onRequest = (context) => relayOrNext(context);
