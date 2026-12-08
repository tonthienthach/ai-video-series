import { AsyncLocalStorage } from "node:async_hooks";

const storage = new AsyncLocalStorage();

/**
 * Chạy `fn` với bộ credentials/cấu hình riêng cho job này.
 * Không đụng vào process.env nên nhiều job song song không ghi đè key của nhau.
 * @param {Record<string,string|undefined>} overrides - ví dụ { GEMINI_API_KEY: "..." }
 */
export function runWithCredentials(overrides, fn) {
  const clean = {};
  for (const [k, v] of Object.entries(overrides || {})) {
    if (v !== undefined && v !== null && String(v).trim()) {
      clean[k] = String(v).trim();
    }
  }
  return storage.run(clean, fn);
}

/** Đọc biến cấu hình: ưu tiên giá trị của job hiện tại, rồi tới process.env. */
export function env(name) {
  const ctx = storage.getStore();
  if (ctx && Object.prototype.hasOwnProperty.call(ctx, name)) return ctx[name];
  return process.env[name];
}
