import test from "node:test";
import assert from "node:assert/strict";
import {
  sceneTotalDuration,
  splitNarrationIntoBlocks,
  buildSubtitleForceStyle,
} from "../src/editor.js";
import { prepareSpeechText } from "../src/tts.js";
import { env, runWithCredentials } from "../src/credentials.js";

const NL = String.fromCharCode(10);

test("sceneTotalDuration làm tròn lên theo frame 30fps", () => {
  assert.equal(sceneTotalDuration(10.2), 10.5);
  const d = sceneTotalDuration(9.552);
  assert.ok(Math.abs(d * 30 - Math.round(d * 30)) < 1e-9, "phải là bội số của 1 frame");
  assert.ok(d >= 9.552 + 0.3);
});

test("prepareSpeechText escape XML và chuẩn hoá NFC", () => {
  assert.equal(prepareSpeechText("R&D <3"), "R&amp;D &lt;3");
  const nfd = "Tie" + String.fromCharCode(0x0302, 0x0301) + "ng"; // dấu tách rời
  assert.equal(prepareSpeechText(nfd), prepareSpeechText(nfd.normalize("NFC")));
  assert.ok(!prepareSpeechText("a" + String.fromCharCode(0) + "b").includes(String.fromCharCode(0)));
});

test("splitNarrationIntoBlocks: tối đa 2 dòng, không dòng nào vượt giới hạn", () => {
  const text =
    "Chiều Sài Gòn đổ cơn mưa bất chợt. Giữa con hẻm nhỏ yên tĩnh, ánh đèn vàng từ quán cà phê cũ hắt ra mặt đường ướt át, như đang chờ đợi một cuộc hội ngộ.";
  const blocks = splitNarrationIntoBlocks(text, 38);
  assert.ok(blocks.length >= 2);
  for (const b of blocks) {
    const lines = b.split(NL);
    assert.ok(lines.length <= 2, "tối đa 2 dòng: " + b);
    for (const l of lines) assert.ok(l.length <= 38, "dòng quá dài: " + l);
  }
  assert.equal(blocks.join(" ").replace(/\s+/g, " "), text);
});

test("buildSubtitleForceStyle chặn chèn filter qua tên font/màu", () => {
  const style = buildSubtitleForceStyle({
    font_name: "x',drawtext=textfile=/etc/passwd",
    primary_color: "bad",
    font_size: 99999,
  });
  assert.ok(!style.includes("drawtext"));
  assert.ok(!style.includes("'"));
  assert.match(style, /PrimaryColour=&H00FFFFFF/);
  assert.match(style, /FontSize=72/);
});

test("runWithCredentials cô lập key giữa các job chạy song song", async () => {
  const run = (key, ms) =>
    runWithCredentials({ GEMINI_API_KEY: key }, async () => {
      await new Promise((r) => setTimeout(r, ms));
      return env("GEMINI_API_KEY");
    });
  const [a, b] = await Promise.all([run("key-A", 30), run("key-B", 5)]);
  assert.equal(a, "key-A");
  assert.equal(b, "key-B");
});
