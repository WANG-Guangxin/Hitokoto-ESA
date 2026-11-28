#!/usr/bin/env node
/**
 * 本地冒烟测试：直接调用 ESA 入口（src/index.js），不依赖 esa-cli。
 *
 *   node scripts/smoke-test.mjs             # 走原生 DecompressionStream
 *   node scripts/smoke-test.mjs --fallback  # 强制走 fflate 兜底解压
 *
 * 覆盖：默认 JSON、分类过滤、长度过滤、文本/JS/JSONP 三种编码、错误参数、
 * CORS、健康检查、随机性，以及「函数包 < ESA 4 MB 上限」这一硬约束。
 */
import assert from "node:assert/strict";
import { readdir, stat } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const fallback = process.argv.includes("--fallback");

if (fallback) {
  // 让 inflate.js 走 fflate 分支（必须在 import 之前设置）。
  globalThis.__HITOKOTO_DISABLE_NATIVE_GUNZIP__ = true;
}

const { default: worker } = await import("../src/index.js");

const BASE_URL = "https://hitokoto.example.com";

async function request(query = "", { method = "GET" } = {}) {
  return worker.fetch(
    new Request(`${BASE_URL}/${query}`, { method }),
    {},
    { DEV_ENV: "true" },
  );
}

let checks = 0;
function ok(label) {
  checks += 1;
  console.log(`  ✓ ${label}`);
}

console.log(
  `\n[smoke] decompressor = ${fallback ? "fflate (fallback)" : "DecompressionStream (native)"}`,
);

const started = performance.now();

/* --- 基础 JSON ---------------------------------------------------- */
{
  const response = await request("");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /application\/json/);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");

  const body = await response.json();
  assert.ok("abcdefghijkl".includes(body.type), `unexpected type ${body.type}`);
  assert.equal(typeof body.id, "number");
  assert.equal(typeof body.uuid, "string");
  assert.equal(typeof body.hitokoto, "string");
  assert.ok(body.hitokoto.length > 0);
  assert.ok(Array.isArray(body.creator_uid) === false);
  ok("default request returns a valid sentence");
}

/* --- 分类过滤 ------------------------------------------------------ */
{
  const body = await (await request("?c=a")).json();
  assert.equal(body.type, "a");
  ok("?c=a is honoured");
}

{
  const body = await (await request("?c=z")).json();
  assert.equal(body.type, "a");
  ok("unknown category falls back to a (same as official API)");
}

{
  const body = await (await request("?c=a&c=b")).json();
  assert.ok(body.type === "a" || body.type === "b", body.type);
  ok("repeated ?c= picks among the requested categories");
}

/* --- 长度过滤 ------------------------------------------------------ */
{
  const body = await (await request("?min_length=10&max_length=10")).json();
  assert.equal(body.length, 10);
  ok("min_length/max_length are honoured exactly");
}

{
  const response = await request("?c=a&min_length=9999&max_length=10000");
  assert.equal(response.status, 404);
  const body = await response.json();
  assert.equal(body.code, 404);
  ok("no eligible sentence yields 404");
}

/* --- 输出编码 ------------------------------------------------------ */
{
  const response = await request("?encode=text");
  assert.equal(response.status, 200);
  assert.match(response.headers.get("content-type"), /text\/plain/);
  const body = await response.text();
  assert.ok(body.length > 0);
  assert.ok(!body.startsWith("{"));
  ok("encode=text returns plain text");
}

{
  const response = await request("?encode=js&select=%23hitokoto");
  assert.match(response.headers.get("content-type"), /javascript/);
  const body = await response.text();
  assert.ok(body.startsWith("(function hitokoto(){"));
  assert.ok(body.includes('querySelector("#hitokoto")'));
  assert.ok(body.includes("innerText"));
  ok("encode=js injects into the given selector");
}

{
  const body = await (await request("?encode=js&callback=foo")).text();
  assert.ok(body.startsWith(';foo("'));
  assert.ok(body.endsWith(');'));
  ok("encode=js + callback wraps the script in a JSONP call");
}

{
  const body = await (await request("?callback=moe&c=a")).text();
  assert.ok(body.startsWith(';moe("'), body.slice(0, 20));
  assert.ok(body.endsWith(');'));
  // 官方行为：JSONP 的参数是「JSON 字符串」，前端需要二次 JSON.parse。
  const argument = body.slice(";moe(".length, -");".length);
  const payload = JSON.parse(JSON.parse(argument));
  assert.equal(payload.type, "a");
  ok("JSON payload + callback matches the official string-in-string JSONP");
}

/* --- 参数校验 ------------------------------------------------------ */
{
  assert.equal((await request("?min_length=abc")).status, 400);
  assert.equal((await request("?max_length=-1")).status, 400);
  assert.equal((await request("?min_length=20&max_length=5")).status, 400);
  assert.equal((await request("?callback=alert(1)")).status, 400);
  ok("invalid parameters are rejected with 400");
}

/* --- CORS / 健康检查 ----------------------------------------------- */
{
  const response = await request("", { method: "OPTIONS" });
  assert.equal(response.status, 204);
  assert.equal(response.headers.get("access-control-allow-origin"), "*");
  ok("OPTIONS preflight returns 204 with CORS headers");
}

{
  const response = await request("", { method: "HEAD" });
  assert.equal(response.status, 200);
  ok("HEAD is supported");
}

{
  const body = await (await request("health")).json();
  assert.equal(body.status, "ok");
  assert.match(body.version, /^[0-9a-f]{12}$/);
  assert.ok(body.total > 10_000, `only ${body.total} sentences`);
  assert.equal(body.categories.length, 12);
  ok(`/health reports version ${body.version} with ${body.total} sentences`);
}

/* --- 随机性 -------------------------------------------------------- */
{
  const ids = new Set();
  for (let index = 0; index < 20; index += 1) {
    ids.add((await (await request("")).json()).id);
  }
  assert.ok(ids.size > 1, "20 requests returned the same sentence");
  ok(`20 requests returned ${ids.size} distinct sentences`);
}

/* --- 函数包体积 ---------------------------------------------------- */
{
  let bytes = 0;
  const walk = async (dir) => {
    for (const entry of await readdir(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
      } else {
        bytes += (await stat(full)).size;
      }
    }
  };
  await walk(path.join(root, "src"));

  const budget = 4 * 1024 * 1024;
  assert.ok(
    bytes < budget,
    `src/ is ${(bytes / 1024 / 1024).toFixed(2)} MB, over ESA's 4 MB code limit`,
  );
  ok(`src/ totals ${(bytes / 1024 / 1024).toFixed(2)} MB (< 4 MB ESA limit)`);
}

console.log(
  `\n[smoke] ${checks} checks passed in ${(performance.now() - started).toFixed(0)} ms\n`,
);
