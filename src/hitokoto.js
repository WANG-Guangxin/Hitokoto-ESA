/**
 * 一言（Hitokoto）API —— 阿里云 ESA「函数和 Pages」版。
 *
 * 设计要点（都是为了适配 ESA 边缘函数的限制）：
 *  1. 句子数据以 gzip + base64 的形式编译进函数包，运行时不发任何网络请求；
 *  2. 12 个分类各自一个模块，按分类懒解压 + isolate 内缓存，避免每请求都解压全量；
 *  3. 随机时按「符合长度条件的句子数」加权，一次就算出该选哪个分类，
 *     不需要把 12 个分类都解压出来比较；
 *  4. 函数包约 1.5 MB，远低于 ESA 的 4 MB 代码包上限。
 *
 * 返回格式对齐官方 v1 接口（https://developer.hitokoto.cn/sentence/），
 * 包括 `;callback("...")` 这种「参数是字符串」的 JSONP 写法。
 *
 * 数据来源于 hitokoto-osc/sentences-bundle（见 sentences/）。
 */
import sentenceIndex from "./sentence-index.js";
import { compressedSentences } from "./data/index.js";
import { gunzipToText } from "./inflate.js";

/** 会写进 X-Source-Code 响应头，fork 后改成你自己的仓库地址即可。 */
const REPO_URL = "https://github.com/WANG-Guangxin/Hitokoto-ESA";

const CORS_HEADERS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Methods": "GET, HEAD, OPTIONS",
  "Access-Control-Allow-Headers": "Content-Type",
  "Access-Control-Max-Age": "86400",
  "X-Content-Type-Options": "nosniff",
  "X-Source-Code": REPO_URL,
};

/** 一言每次都要随机，绝不能被浏览器/CDN 缓存。 */
const NO_STORE_HEADERS = { "Cache-Control": "no-store" };

/** 数据集版本号，方便确认某次发布到底有没有生效（数据一变版本就变）。 */
const DATASET_HEADERS = { "X-Hitokoto-Version": sentenceIndex.version };

const CATEGORY_KEYS = Object.keys(sentenceIndex.categories).sort();

/** JSONP 回调名只允许合法标识符，避免把任意 JS 拼进响应。 */
const CALLBACK_PATTERN = /^[A-Za-z_$][A-Za-z0-9_$.]{0,127}$/;

/**
 * isolate 内缓存：同一个边缘节点上后续请求直接命中内存。
 * 最坏情况 12 个分类约 10 MB（原文体量），实际通常只会用到少数几个分类。
 */
const sentenceCache = new Map();

/* ------------------------------------------------------------------ */
/* 响应构造                                                            */
/* ------------------------------------------------------------------ */

function jsonResponse(body, status = 200, extraHeaders = {}) {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      "Content-Type": "application/json; charset=UTF-8",
      ...CORS_HEADERS,
      ...DATASET_HEADERS,
      ...NO_STORE_HEADERS,
      ...extraHeaders,
    },
  });
}

function textResponse(content, contentType) {
  return new Response(content, {
    headers: {
      "Content-Type": `${contentType}; charset=UTF-8`,
      ...CORS_HEADERS,
      ...DATASET_HEADERS,
      ...NO_STORE_HEADERS,
    },
  });
}

/**
 * 错误响应。格式与官方 `/` 出错时看到的 `{code,message,timestamp}` 一致。
 * DEV_ENV=true 时把原始异常信息带出来，方便线上排查。
 */
function errorResponse(status, message, error, env) {
  const devMode = String(env?.DEV_ENV ?? "").toLowerCase() === "true";
  const detail = devMode && error ? error.message || String(error) : message;

  return jsonResponse(
    {
      code: status,
      message: detail,
      timestamp: Date.now(),
    },
    status,
  );
}

/* ------------------------------------------------------------------ */
/* 数据解压                                                            */
/* ------------------------------------------------------------------ */

function base64ToBytes(base64) {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) {
    bytes[index] = binary.charCodeAt(index);
  }
  return bytes;
}

async function loadCategory(key) {
  const cached = sentenceCache.get(key);
  if (cached) return cached;

  const compressed = compressedSentences[key];
  if (!compressed) {
    throw new Error(`No embedded sentence data for category "${key}"`);
  }

  let stage = "base64";
  try {
    const bytes = base64ToBytes(compressed);
    stage = "gunzip";
    const text = await gunzipToText(bytes);
    stage = "json";
    const list = JSON.parse(text);

    if (!Array.isArray(list)) {
      throw new Error(`expected an array, got ${typeof list}`);
    }

    sentenceCache.set(key, list);
    return list;
  } catch (error) {
    throw new Error(`[${key}] ${stage}: ${error?.message || String(error)}`);
  }
}

/* ------------------------------------------------------------------ */
/* 随机挑选                                                            */
/* ------------------------------------------------------------------ */

function sentenceLength(sentence) {
  const value = Number(sentence?.length);
  return Number.isFinite(value) ? value : String(sentence?.hitokoto ?? "").length;
}

function eligibleCount(key, minLength, maxLength) {
  const info = sentenceIndex.categories[key];
  if (!info) return 0;

  let count = 0;
  for (const [rawLength, bucketCount] of Object.entries(info.lengths)) {
    const length = Number(rawLength);
    if (length >= minLength && length <= maxLength) {
      count += bucketCount;
    }
  }
  return count;
}

/**
 * 在给定的分类集合里按「符合条件的句子数」加权选一个分类。
 * 权重来自预生成的长度直方图，不需要解压数据即可计算。
 */
function pickCategory(keys, minLength, maxLength) {
  let total = 0;
  const candidates = [];

  for (const key of keys) {
    const count = eligibleCount(key, minLength, maxLength);
    if (count > 0) {
      candidates.push([key, count]);
      total += count;
    }
  }

  if (total === 0) return null;

  let needle = Math.random() * total;
  for (const [key, count] of candidates) {
    if (needle < count) return key;
    needle -= count;
  }
  return candidates[candidates.length - 1][0];
}

function filterByLength(list, minLength, maxLength) {
  return list.filter((sentence) => {
    const length = sentenceLength(sentence);
    return length >= minLength && length <= maxLength;
  });
}

function randomItem(list) {
  return list[Math.floor(Math.random() * list.length)];
}

/**
 * 先按权重选分类，再在该分类里随机取一句。
 * 万一直方图和实际数据对不上（理论上不会），就把该分类剔掉重试。
 */
async function selectSentence(keys, minLength, maxLength) {
  const pool = keys.slice();

  while (pool.length > 0) {
    const key = pickCategory(pool, minLength, maxLength);
    if (!key) return null;

    const list = await loadCategory(key);
    const matches = filterByLength(list, minLength, maxLength);
    if (matches.length > 0) return randomItem(matches);

    pool.splice(pool.indexOf(key), 1);
  }

  return null;
}

/* ------------------------------------------------------------------ */
/* 参数解析                                                            */
/* ------------------------------------------------------------------ */

/**
 * `?c=a` 可重复；未知分类按官方语义当作动画（a）。
 * 不传 c 表示「全部分类里随机」。
 */
function readCategories(params) {
  const requested = params.getAll("c");
  if (requested.length === 0) return [];

  const keys = [];
  for (const value of requested) {
    const key = String(value).trim().toLowerCase();
    if (!key) continue;
    keys.push(CATEGORY_KEYS.includes(key) ? key : "a");
  }
  return [...new Set(keys)];
}

function readLength(params, name, fallback) {
  if (!params.has(name)) return { value: fallback };

  const raw = String(params.get(name)).trim();
  if (!/^\d+$/.test(raw)) {
    return { error: `${name} 必须是非负整数` };
  }
  return { value: Number.parseInt(raw, 10) };
}

/** 生成可安全嵌入 <script> 的 JS 字符串字面量。 */
function jsString(value) {
  return JSON.stringify(String(value)).replace(
    /[<>&\u2028\u2029]/g,
    (char) =>
      ({
        "<": "\\u003c",
        ">": "\\u003e",
        "&": "\\u0026",
        "\u2028": "\\u2028",
        "\u2029": "\\u2029",
      })[char],
  );
}

function buildPayload(sentence) {
  return {
    id: sentence.id,
    uuid: sentence.uuid,
    hitokoto: sentence.hitokoto,
    type: sentence.type,
    from: sentence.from,
    from_who: sentence.from_who,
    creator: sentence.creator,
    creator_uid: sentence.creator_uid,
    reviewer: sentence.reviewer,
    commit_from: sentence.commit_from,
    created_at: sentence.created_at,
    length: sentenceLength(sentence),
  };
}

/* ------------------------------------------------------------------ */
/* 主处理函数                                                          */
/* ------------------------------------------------------------------ */

export async function handleRequest(request, env = {}) {
  try {
    if (request.method === "OPTIONS") {
      return new Response(null, {
        status: 204,
        headers: { ...CORS_HEADERS, ...NO_STORE_HEADERS },
      });
    }

    const url = new URL(request.url);
    const params = url.searchParams;

    // 轻量健康检查，用来确认版本发布有没有生效。
    if (url.pathname === "/health") {
      return jsonResponse({
        status: "ok",
        version: sentenceIndex.version,
        total: sentenceIndex.total,
        categories: CATEGORY_KEYS,
      });
    }

    const min = readLength(params, "min_length", 0);
    if (min.error) return errorResponse(400, min.error, null, env);

    const max = readLength(params, "max_length", 30);
    if (max.error) return errorResponse(400, max.error, null, env);

    if (max.value < min.value) {
      return errorResponse(400, "max_length 不能小于 min_length", null, env);
    }

    const encodeType = params.get("encode") || "json";
    const callback = params.get("callback");
    if (callback && !CALLBACK_PATTERN.test(callback)) {
      return errorResponse(400, "callback 必须是一个合法的 JS 标识符", null, env);
    }

    const requested = readCategories(params);
    const sentence = await selectSentence(
      requested.length > 0 ? requested : CATEGORY_KEYS,
      min.value,
      max.value,
    );

    if (!sentence) {
      return errorResponse(
        404,
        requested.length > 0
          ? "没有在该类别找到符合长度条件的一言"
          : "没有找到符合长度条件的一言",
        null,
        env,
      );
    }

    const payload = buildPayload(sentence);

    if (encodeType === "text") {
      // 文本模式不支持 JSONP（官方同样不支持），callback 直接忽略。
      return textResponse(sentence.hitokoto, "text/plain");
    }

    if (encodeType === "js") {
      const selector = params.get("select") || ".hitokoto";
      const script = `(function hitokoto(){var hitokoto=${jsString(
        sentence.hitokoto,
      )};var dom=document.querySelector(${jsString(
        selector,
      )});Array.isArray(dom)?dom[0].innerText=hitokoto:dom.innerText=hitokoto;})()`;
      const content = callback ? `;${callback}(${jsString(script)});` : script;
      return textResponse(content, "application/javascript");
    }

    if (callback) {
      // 与官方一致：参数是「JSON 字符串」而不是对象，前端需要再 parse 一次。
      return textResponse(
        `;${callback}(${jsString(JSON.stringify(payload))});`,
        "application/javascript",
      );
    }

    return jsonResponse(payload);
  } catch (error) {
    // ESA 的 console 只保证有 log/alert，用 log 最保险。
    console.log("Hitokoto API error:", error);
    return errorResponse(500, "服务器内部错误", error, env);
  }
}
