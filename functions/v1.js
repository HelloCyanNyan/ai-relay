// /v1 → 透传到上游的 /v1（例如 Bearer sk-xxx@openai.com）。
import { relayOrNext } from './_lib/relay.js';

export const onRequest = (context) => relayOrNext(context);
