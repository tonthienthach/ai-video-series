import * as path from "node:path";

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

/**
 * Chuẩn hoá một tên (series/tập) thành phân đoạn tên file an toàn:
 * bỏ dấu tiếng Việt, chỉ giữ [A-Za-z0-9_-], tối đa 60 ký tự.
 */
export function safeSegment(value: unknown, fallback: string): string {
  const cleaned = String(value ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/đ/g, "d")
    .replace(/Đ/g, "D")
    .replace(/[^a-zA-Z0-9_-]+/g, "_")
    .replace(/^[_.-]+|[_.-]+$/g, "")
    .slice(0, 60);
  return cleaned || fallback;
}

/** Đảm bảo `target` nằm trong `root`, nếu không thì ném lỗi. */
export function assertInside(root: string, target: string): string {
  const resolvedRoot = path.resolve(root);
  const resolved = path.resolve(target);
  if (
    resolved !== resolvedRoot &&
    !resolved.startsWith(resolvedRoot + path.sep)
  ) {
    throw new Error("Đường dẫn nằm ngoài thư mục cho phép.");
  }
  return resolved;
}
