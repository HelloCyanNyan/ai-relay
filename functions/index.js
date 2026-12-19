// 根路径 "/"：带 Authorization 时走中转，否则交给静态 index.html。
import { relayOrNext } from './_lib/relay.js';

export const onRequest = (context) => relayOrNext(context);
