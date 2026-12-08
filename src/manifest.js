import crypto from "node:crypto";
import fs from "node:fs/promises";
import { createReadStream } from "node:fs";
import path from "node:path";

/**
 * Manifest theo nội dung (content-addressed) cho một tập.
 *
 * Mỗi artifact (storyboard, audio, ảnh, clip...) có một "khoá" = hash của TẤT CẢ đầu vào
 * làm ra nó (văn bản, giọng, prompt, model, hash file nguồn...). Khi chạy lại:
 *   - khoá khớp  -> dùng lại file (resume),
 *   - khoá khác  -> đầu vào đã đổi, xoá file cũ để tạo lại,
 *   - chưa có khoá nhưng file có sẵn (dữ liệu cũ trước khi có manifest) -> "nhận nuôi", ghi khoá hiện tại.
 */

const MANIFEST_FILE = "manifest.json";
const MANIFEST_VERSION = 1;

/** sha256 của một giá trị bất kỳ (object được serialize ổn định theo thứ tự khoá). */
export function hashOf(...parts) {
  const h = crypto.createHash("sha256");
  for (const part of parts) {
    h.update(stableStringify(part));
    h.update("|");
  }
  return h.digest("hex").slice(0, 32);
}

function stableStringify(value) {
  if (value === undefined) return "undefined";
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableStringify).join(",")}]`;
  const keys = Object.keys(value).sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${stableStringify(value[k])}`).join(",")}}`;
}

/** sha256 nội dung của một file (stream, không đọc cả file vào RAM). */
export function hashFile(filePath) {
  return new Promise((resolve, reject) => {
    const h = crypto.createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("error", reject);
    stream.on("data", (chunk) => h.update(chunk));
    stream.on("end", () => resolve(h.digest("hex").slice(0, 32)));
  });
}

async function nonEmpty(filePath) {
  try {
    const stat = await fs.stat(filePath);
    return stat.size > 0;
  } catch {
    return false;
  }
}

export class Manifest {
  constructor(filePath, entries = {}) {
    this.filePath = filePath;
    this.entries = entries;
    this.writeChain = Promise.resolve();
  }

  static async load(dir) {
    const filePath = path.join(dir, MANIFEST_FILE);
    let entries = {};
    try {
      const raw = JSON.parse(await fs.readFile(filePath, "utf-8"));
      if (raw && raw.version === MANIFEST_VERSION && raw.entries) {
        entries = raw.entries;
      }
    } catch {
      // Chưa có hoặc hỏng -> bắt đầu rỗng; file có sẵn sẽ được "nhận nuôi".
    }
    return new Manifest(filePath, entries);
  }

  get(name) {
    return this.entries[name];
  }

  set(name, key) {
    this.entries[name] = key;
  }

  /** Ghi atomic (file tạm + rename), tuần tự hoá các lần ghi đồng thời. */
  save() {
    const run = async () => {
      await fs.mkdir(path.dirname(this.filePath), { recursive: true });
      const tmp = `${this.filePath}.${process.pid}.part`;
      const body = JSON.stringify(
        { version: MANIFEST_VERSION, entries: this.entries },
        null,
        2
      );
      await fs.writeFile(tmp, body, "utf-8");
      await fs.rename(tmp, this.filePath);
    };
    this.writeChain = this.writeChain.then(run, run);
    return this.writeChain;
  }

  /**
   * Đối chiếu một artifact với khoá mong đợi.
   * @returns {Promise<"fresh"|"stale"|"adopted"|"missing">}
   *  - fresh:   file có sẵn và khoá khớp
   *  - stale:   file có sẵn nhưng đầu vào đã đổi -> file đã bị xoá để tạo lại
   *  - adopted: file có sẵn từ trước khi có manifest -> ghi nhận khoá hiện tại
   *  - missing: chưa có file
   */
  async reconcile(name, key, absPath, log = console.log) {
    const exists = await nonEmpty(absPath);
    const previous = this.get(name);
    if (!exists) return "missing";
    if (previous && previous !== key) {
      await fs.rm(absPath, { force: true });
      log(`[Manifest] ${name}: đầu vào đã thay đổi -> sẽ tạo lại.`);
      return "stale";
    }
    if (!previous) {
      this.set(name, key);
      return "adopted";
    }
    return "fresh";
  }
}
