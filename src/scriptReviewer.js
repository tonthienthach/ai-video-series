import fs from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI } from "@google/genai";
import { env } from "./credentials.js";

async function callGeminiTextWithFallback(ai, systemInstruction, userPrompt) {
  const candidateModels = [
    env("GEMINI_DIRECTOR_MODEL") || "gemini-3.5-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash",
  ];
  const maxAttemptsPerModel = 3;
  let lastErr;

  for (const modelName of candidateModels) {
    for (let attempt = 1; attempt <= maxAttemptsPerModel; attempt++) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: userPrompt,
          config: {
            systemInstruction,
            temperature: 0.4,
          },
        });
        const text = response?.text?.trim();
        if (!text) throw new Error("Gemini không trả về nội dung.");
        return text;
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || "");
        if (err?.status === 404 || /404|NOT_FOUND/i.test(msg)) break;
        const isTransient =
          err?.status === 503 ||
          err?.status === 429 ||
          /503|429|UNAVAILABLE|high demand/i.test(msg);
        if (isTransient && attempt < maxAttemptsPerModel) {
          await new Promise((r) => setTimeout(r, attempt * 3000));
          continue;
        }
        if (isTransient) break;
        throw err;
      }
    }
  }
  throw lastErr || new Error("Không thể gọi Gemini Script Reviewer.");
}

/**
 * Tự động xét duyệt và chuyển thể kịch bản thô sang dạng Truyện Kể (Storytelling)
 * phù hợp với Ken Burns + TTS (10-18s/shot), có cơ chế resume nếu đã chuyển thể.
 *
 * @param {object} params
 * @param {string} params.scriptPath - Đường dẫn file kịch bản gốc
 * @param {string} params.adaptedScriptPath - Đường dẫn lưu bản truyện kể đầu ra
 * @param {object} params.characters - Danh sách nhân vật từ config
 * @param {function} [params.onProgress] - Callback tiến độ
 * @returns {Promise<string>} Đường dẫn tới file kịch bản đã chuyển thể
 */
export async function adaptScriptForStorytelling({
  scriptPath,
  adaptedScriptPath,
  characters = {},
  onProgress = () => {},
}) {
  try {
    const stat = await fs.stat(adaptedScriptPath);
    if (stat.size > 0) {
      onProgress({
        stage: "script_review",
        message: `Đã có sẵn bản chuyển thể truyện kể: ${path.basename(adaptedScriptPath)} -> Bỏ qua.`,
      });
      return adaptedScriptPath;
    }
  } catch {
    // Chưa tồn tại -> tiến hành chuyển thể
  }

  const apiKey = env("GEMINI_API_KEY");
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    throw new Error("Thiếu GEMINI_API_KEY trong .env.");
  }

  const rawScript = await fs.readFile(scriptPath, "utf-8");
  if (!rawScript.trim()) {
    throw new Error(`File kịch bản rỗng: ${scriptPath}`);
  }

  onProgress({
    stage: "script_review",
    message: `Đang tự động xét duyệt & chuyển thể kịch bản sang dạng Truyện Kể: ${path.basename(scriptPath)}...`,
  });

  const ai = new GoogleGenAI({ apiKey });
  const charList = Object.keys(characters).join(", ");

  const systemInstruction = `Bạn là Biên tập viên Cấp cao chuyên chuyển thể kịch bản sang thể loại VIDEO TRUYỆN KỂ (Storytelling Ken Burns + TTS).

Nhiệm vụ: Chuyển đổi kịch bản đầu vào thành bản Kịch Bản Truyện Kể giữ nguyên toàn bộ cốt truyện, tình tiết và cảm xúc, nhưng tối ưu để đọc bằng giọng AI + minh họa ảnh tĩnh:

Quy tắc bắt buộc:
1. Cấu trúc lại theo các mục "## Cảnh 1 – ...", "## Cảnh 2 – ..." (nếu kịch bản có nhiều cảnh).
2. Trong mỗi Cảnh, viết thành các đoạn văn liền mạch, mỗi đoạn dài **2–4 câu (35–60 từ tiếng Việt ≈ 10–16 giây đọc)** tương ứng 1 bức tranh/khung hình tĩnh hoàn chỉnh.
3. **KHÔNG để thoại 2–5 chữ rời rạc** (như "Nguồn phát?", "Rõ.", "Chúng không né tránh!"). Hãy gộp các câu đáp ngắn vào mạch kể giàu hình ảnh của Narrator, và chỉ giữ nguyên lời thoại trực tiếp khi câu thoại thực sự đắt giá về cảm xúc hoặc bước ngoặt.
4. Ghi rõ nhãn nhân vật ở đầu mỗi đoạn theo đúng danh sách nhân vật hợp lệ (${charList || "Narrator"}) theo format:
   **Narrator:** <lời dẫn chuyện>
   **Aria Voss:** "<lời thoại đắt giá>"
5. Không viết ghi chú kỹ thuật sân khấu như [im lặng], (nhìn xa) hay mục "Âm thanh và nhạc" tách rời; hãy biến không khí và khoảng lặng thành văn phong kể chuyện có dấu ngắt nghỉ tự nhiên (..., , .).
6. Xuất thuần nội dung kịch bản đã chuyển thể bằng Markdown, không thêm lời bình luận thừa ở đầu/cuối.`;

  const adapted = await callGeminiTextWithFallback(
    ai,
    systemInstruction,
    `Hãy chuyển thể kịch bản sau sang dạng Truyện Kể chuẩn:\n\n${rawScript}`
  );

  await fs.mkdir(path.dirname(adaptedScriptPath), { recursive: true });
  await fs.writeFile(adaptedScriptPath, adapted, "utf-8");

  onProgress({
    stage: "script_review",
    message: `Đã xuất bản Truyện Kể tại: ${adaptedScriptPath}`,
  });

  return adaptedScriptPath;
}
