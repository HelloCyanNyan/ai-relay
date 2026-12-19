// 全局中间件：拦截所有带 Authorization 的请求（含任意路径），交给中转核心处理。
import { relayOrNext } from './_lib/relay.js';

export const onRequest = (context) => relayOrNext(context);
