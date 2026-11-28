/**
 * gzip 解压：优先用运行时原生的 DecompressionStream。
 *
 * ESA 的 RuntimeAPI 手册里 DecompressionStream 是受支持项：
 *   https://help.aliyun.com/zh/edge-security-acceleration/esa/user-guide/runtimeapi-manual
 * 原生实现由 V8/libdeflate 完成，比纯 JS 快一个数量级，冷启动时解压 300 KB
 * 级别的分类数据只要几毫秒（函数 CPU 上限只有 100 ms，这点很关键）。
 *
 * 但边缘运行时是会演进的，为了避免某天新节点上 DecompressionStream 缺失或行为
 * 变化导致接口整体 500，这里保留 fflate（MIT，纯 JS）作为兜底：原生能力不可用、
 * 或者原生解压抛错时都会回落到它。
 */
import { gunzipSync } from "./vendor/fflate.js";

const textDecoder = new TextDecoder();

/**
 * @param {Uint8Array} bytes gzip 压缩后的字节
 * @returns {Promise<string>} 解压后的 UTF-8 文本
 */
export async function gunzipToText(bytes) {
  if (canUseNative()) {
    try {
      // new Response(bytes) 会把字节包成可读流，pipeThrough 交给原生解压器。
      const stream = new Response(bytes).body.pipeThrough(
        new DecompressionStream("gzip"),
      );
      return await new Response(stream).text();
    } catch (error) {
      // 只记一次日志（每个分类每个 isolate 至多一次），然后走兜底。
      console.log(
        "[hitokoto] native gunzip failed, falling back to fflate:",
        error?.message || String(error),
      );
    }
  }

  return textDecoder.decode(gunzipSync(bytes));
}

function canUseNative() {
  return (
    typeof DecompressionStream === "function" &&
    !globalThis.__HITOKOTO_DISABLE_NATIVE_GUNZIP__
  );
}
