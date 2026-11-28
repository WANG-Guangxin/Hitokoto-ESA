/**
 * 阿里云 ESA「函数和 Pages」边缘函数入口。
 *
 * ESA 的 fetch 签名是 `fetch(request, context, env)`——注意 env 是**第三个**
 * 参数（与 Cloudflare Workers 的 `fetch(request, env, ctx)` 相反），
 * 见官方文档《函数变量》「通过 fetch 入口函数参数获取」。
 *
 * 所有真正的逻辑都在 ./hitokoto.js，方便在 Node 里直接单测。
 */
import { handleRequest } from "./hitokoto.js";

export default {
  /**
   * @param {Request} request
   * @param {{ waitUntil?: (p: Promise<unknown>) => void }} context
   * @param {Record<string, string>} env 控制台「函数变量」，如 DEV_ENV
   */
  async fetch(request, context, env) {
    return handleRequest(request, env);
  },
};
