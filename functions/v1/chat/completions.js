// /v1/chat/completions → 上游同名接口，流式 SSE 原样回传。
import { relayOrNext } from '../../_lib/relay.js';

export const onRequest = (context) => relayOrNext(context);
