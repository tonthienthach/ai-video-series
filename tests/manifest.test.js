import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { Manifest, hashOf, hashFile } from "../src/manifest.js";
import { audioKeyFor, imageKeyFor } from "../src/pipeline.js";

async function tmpDir() {
  return fs.mkdtemp(path.join(os.tmpdir(), "manifest-test-"));
}

test("hashOf ổn định theo thứ tự khoá và phân biệt giá trị", () => {
  assert.equal(hashOf({ a: 1, b: 2 }), hashOf({ b: 2, a: 1 }));
  assert.notEqual(hashOf({ a: 1 }), hashOf({ a: 2 }));
  assert.notEqual(hashOf("ab", "c"), hashOf("a", "bc"));
});

test("reconcile: missing -> adopted -> fresh -> stale (xoá file cũ)", async () => {
  const dir = await tmpDir();
  try {
    const file = path.join(dir, "audio.mp3");
    const m = await Manifest.load(dir);
    const quiet = () => {};

    assert.equal(await m.reconcile("audio/1", "k1", file, quiet), "missing");

    await fs.writeFile(file, "data");
    assert.equal(await m.reconcile("audio/1", "k1", file, quiet), "adopted");
    assert.equal(m.get("audio/1"), "k1");
    assert.equal(await m.reconcile("audio/1", "k1", file, quiet), "fresh");

    assert.equal(await m.reconcile("audio/1", "k2", file, quiet), "stale");
    await assert.rejects(fs.access(file), "file cũ phải bị xoá để tạo lại");
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("manifest lưu atomic và nạp lại đúng; file hỏng thì bắt đầu rỗng", async () => {
  const dir = await tmpDir();
  try {
    const m = await Manifest.load(dir);
    m.set("x", "1");
    await Promise.all([m.save(), m.save()]);
    const again = await Manifest.load(dir);
    assert.equal(again.get("x"), "1");
    const leftovers = (await fs.readdir(dir)).filter((f) => f.endsWith(".part"));
    assert.deepEqual(leftovers, []);

    await fs.writeFile(path.join(dir, "manifest.json"), "{hỏng");
    const broken = await Manifest.load(dir);
    assert.equal(broken.get("x"), undefined);
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("hashFile đổi khi nội dung đổi", async () => {
  const dir = await tmpDir();
  try {
    const f = path.join(dir, "a.bin");
    await fs.writeFile(f, "one");
    const h1 = await hashFile(f);
    await fs.writeFile(f, "two");
    assert.notEqual(h1, await hashFile(f));
  } finally {
    await fs.rm(dir, { recursive: true, force: true });
  }
});

test("audioKeyFor / imageKeyFor phản ứng đúng với thay đổi đầu vào", () => {
  const scene = { scene_id: 1, narration: "Xin chào", image_prompt: "a cat", character_ref: "A" };
  const characters = { A: { voice_code: "vi-VN-NamMinhNeural", rate: "-4%" } };
  const style = { aspect_ratio: "16:9", prompt_suffix: "cinematic" };

  const a0 = audioKeyFor({ scene, characters, styleGuide: style });
  assert.equal(a0, audioKeyFor({ scene: { ...scene, image_prompt: "dog" }, characters, styleGuide: style }),
    "đổi prompt ảnh không được làm đổi khoá audio");
  assert.notEqual(a0, audioKeyFor({ scene: { ...scene, narration: "Tạm biệt" }, characters, styleGuide: style }));
  assert.notEqual(a0, audioKeyFor({ scene, characters: { A: { voice_code: "vi-VN-NamMinhNeural", rate: "+10%" } }, styleGuide: style }));

  const i0 = imageKeyFor({ scene, styleGuide: style });
  assert.equal(i0, imageKeyFor({ scene: { ...scene, narration: "khác" }, styleGuide: style }),
    "đổi lời đọc không được làm đổi khoá ảnh");
  assert.notEqual(i0, imageKeyFor({ scene: { ...scene, image_prompt: "dog" }, styleGuide: style }));
  assert.notEqual(i0, imageKeyFor({ scene, styleGuide: { ...style, aspect_ratio: "9:16" } }));
  assert.notEqual(i0, imageKeyFor({ scene, styleGuide: { ...style, prompt_suffix: "anime" } }));
});
