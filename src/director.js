import fs from "node:fs/promises";
import path from "node:path";
import { GoogleGenAI, Type } from "@google/genai";

const STORYBOARD_SCHEMA = {
  type: Type.ARRAY,
  description: "Danh sách các cảnh trong tập video theo thứ tự thời gian",
  items: {
    type: Type.OBJECT,
    properties: {
      scene_id: {
        type: Type.INTEGER,
        description: "Số thứ tự cảnh bắt đầu từ 1",
      },
      narration: {
        type: Type.STRING,
        description:
          "Lời bình hoặc lời thoại tiếng Việt chuẩn chính tả, có dấu câu ngắt nghỉ tự nhiên để TTS đọc mượt mà",
      },
      image_prompt: {
        type: Type.STRING,
        description:
          "Prompt tiếng Anh chi tiết để tạo ảnh tĩnh (bao gồm bối cảnh, ánh sáng, bố cục, mô tả nhân vật nếu có và phong cách từ style_guide)",
      },
      camera_effect: {
        type: Type.STRING,
        enum: ["zoom_in", "zoom_out", "pan_left", "pan_right"],
        description:
          "Hiệu ứng chuyển động camera FFmpeg Ken Burns phù hợp với cảm xúc cảnh: zoom_in, zoom_out, pan_left, hoặc pan_right",
      },
      character_ref: {
        type: Type.STRING,
        description:
          "Tên nhân vật chính trong cảnh khớp với characters.json (ví dụ: Minh, Lan, Narrator), để trống nếu không có",
      },
    },
    required: [
      "scene_id",
      "narration",
      "image_prompt",
      "camera_effect",
      "character_ref",
    ],
  },
};

/**
 * Tạo hoặc tải lại storyboard.json từ kịch bản thô bằng Gemini 2.5 Flash.
 *
 * @param {object} params
 * @param {string} params.scriptPath - Đường dẫn file kịch bản .txt
 * @param {string} params.storyboardPath - Đường dẫn file storyboard.json đầu ra
 * @param {object} params.styleGuide - Nội dung config/style_guide.json
 * @param {object} params.characters - Nội dung config/characters.json
 * @returns {Promise<Array<object>>} Danh sách các cảnh đã phân tích
 */
export async function generateStoryboard({
  scriptPath,
  storyboardPath,
  styleGuide,
  characters,
}) {
  try {
    await fs.access(storyboardPath);
    const existingRaw = await fs.readFile(storyboardPath, "utf-8");
    const existing = JSON.parse(existingRaw);
    if (Array.isArray(existing) && existing.length > 0) {
      console.log(
        `[Director] Đã tìm thấy storyboard.json (${existing.length} cảnh) -> Bỏ qua gọi Gemini API (resume).`
      );
      return existing;
    }
  } catch {
    // File chưa tồn tại hoặc không hợp lệ -> tiến hành tạo mới
  }

  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    throw new Error(
      "Thiếu GEMINI_API_KEY trong file .env. Vui lòng cấu hình trước khi chạy."
    );
  }

  const scriptContent = await fs.readFile(scriptPath, "utf-8");
  if (!scriptContent.trim()) {
    throw new Error(`File kịch bản rỗng: ${scriptPath}`);
  }

  console.log(
    `[Director] Đang phân tích kịch bản bằng gemini-3.5-flash-lite: ${path.basename(scriptPath)}...`
  );

  const ai = new GoogleGenAI({ apiKey });

  let styleDocSection = "";
  if (styleGuide.style_doc) {
    try {
      const docAbsPath = path.resolve(process.cwd(), styleGuide.style_doc);
      const docContent = await fs.readFile(docAbsPath, "utf-8");
      if (docContent.trim()) {
        styleDocSection += `\n\n### Master Visual Style Guide (${styleGuide.style_doc}):\n${docContent.trim()}`;
      }
    } catch {
      // Bỏ qua nếu không đọc được file style_doc
    }
  }
  if (styleGuide.character_bible) {
    try {
      const bibleAbsPath = path.resolve(
        process.cwd(),
        styleGuide.character_bible
      );
      const bibleContent = await fs.readFile(bibleAbsPath, "utf-8");
      if (bibleContent.trim()) {
        styleDocSection += `\n\n### Master Character Bible (${styleGuide.character_bible}):\n${bibleContent.trim()}`;
      }
    } catch {
      // Bỏ qua nếu không đọc được file character_bible
    }
  }

  const systemInstruction = `Bạn là Đạo diễn Hình ảnh & Biên kịch AI chuyên nghiệp.
Nhiệm vụ của bạn là chuyển đổi kịch bản văn bản thành danh sách các phân cảnh (storyboard) chuẩn xác để sản xuất video tự động.

Quy tắc bắt buộc:
1. "narration": Giữ nguyên ý nghĩa kịch bản, viết tiếng Việt chuẩn chính tả, dùng dấu phẩy (,), dấu chấm (.), dấu ba chấm (...) hợp lý để bộ đọc TTS ngắt nghỉ tự nhiên. Không viết ký hiệu đặc biệt hoặc ghi chú sân khấu vào narration.
2. "image_prompt": Viết bằng tiếng Anh, mô tả chi tiết khung hình, ánh sáng, góc máy, biểu cảm và hành động nhân vật. Luôn lồng ghép phong cách hình ảnh sau: "${styleGuide.visual_style}".${
    styleGuide.negative_constraints
      ? ` Tuyệt đối tránh: ${styleGuide.negative_constraints}.`
      : ""
  } Nếu cảnh có nhân vật trong danh sách characters, BẮT BUỘC giữ nguyên 100% đặc điểm nhận dạng (tóc, mắt, vết sẹo/nốt ruồi, tuổi, trang phục, phù hiệu) theo trường "visual_lock" / "description" của nhân vật đó, tuyệt đối KHÔNG tự ý thay đổi.
3. "camera_effect": Chọn đúng 1 trong 4 giá trị ("zoom_in", "zoom_out", "pan_left", "pan_right") phù hợp với nhịp điệu và bố cục cảnh (nên xen kẽ đa dạng giữa các cảnh).
4. "character_ref": Ghi đúng tên key nhân vật trong characters.json nếu cảnh có nhân vật đó phát ngôn hoặc là nhân vật trung tâm; nếu chỉ là lời dẫn chuyện chung thì ghi "Narrator".${styleDocSection}`;

  const userPrompt = `Dưới đây là thông tin cấu hình và kịch bản cần phân cảnh:

### Style Guide:
${JSON.stringify(styleGuide, null, 2)}

### Characters:
${JSON.stringify(characters, null, 2)}

### Kịch bản gốc:
${scriptContent}`;

  const candidateModels = [
    process.env.GEMINI_DIRECTOR_MODEL || "gemini-3.5-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash",
  ];
  const maxAttemptsPerModel = 3;
  let response;
  let lastErr;

  outer: for (const modelName of candidateModels) {
    for (let attempt = 1; attempt <= maxAttemptsPerModel; attempt++) {
      try {
        if (attempt === 1 && modelName !== candidateModels[0]) {
          console.log(`[Director] Chuyển sang model dự phòng: ${modelName}...`);
        }
        response = await ai.models.generateContent({
          model: modelName,
          contents: userPrompt,
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: STORYBOARD_SCHEMA,
            temperature: 0.4,
          },
        });
        break outer;
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || "");
        const isNotFound = err?.status === 404 || /404|NOT_FOUND/i.test(msg);
        if (isNotFound) {
          console.warn(`[Director] Model ${modelName} không khả dụng (404), thử model khác...`);
          break;
        }
        const isTransient =
          err?.status === 503 ||
          err?.status === 429 ||
          /503|429|UNAVAILABLE|high demand/i.test(msg);
        if (isTransient && attempt < maxAttemptsPerModel) {
          const delayMs = attempt * 4000;
          console.warn(
            `[Director] ${modelName} tạm quá tải (lần ${attempt}/${maxAttemptsPerModel}), thử lại sau ${delayMs / 1000}s...`
          );
          await new Promise((r) => setTimeout(r, delayMs));
          continue;
        }
        if (isTransient) {
          console.warn(`[Director] ${modelName} vẫn quá tải, thử model dự phòng...`);
          break;
        }
        throw err;
      }
    }
  }

  if (!response) {
    throw lastErr || new Error("Không thể gọi Gemini Director API.");
  }

  const rawText = response.text;
  if (!rawText) {
    throw new Error("Gemini không trả về nội dung JSON hợp lệ.");
  }

  const scenes = JSON.parse(rawText);
  if (!Array.isArray(scenes) || scenes.length === 0) {
    throw new Error("Storyboard trả về rỗng hoặc không đúng định dạng mảng.");
  }

  const validEffects = new Set(["zoom_in", "zoom_out", "pan_left", "pan_right"]);

  // Chuẩn hóa scene_id tuần tự từ 1 và khóa tạo hình nhân vật (anti-drift)
  const normalized = scenes.map((scene, idx) => {
    const effect = String(scene.camera_effect || "").trim();
    const characterRef = String(scene.character_ref || "Narrator").trim();
    let imagePrompt = String(scene.image_prompt || "").trim();

    if (styleGuide.strict_character_lock) {
      const charLock = characters?.[characterRef]?.visual_lock?.trim();
      if (
        charLock &&
        !imagePrompt.toLowerCase().includes(charLock.slice(0, 30).toLowerCase())
      ) {
        imagePrompt = `${charLock}, ${imagePrompt}`;
      }
    }

    return {
      scene_id: Number(scene.scene_id) || idx + 1,
      narration: String(scene.narration || "").trim(),
      image_prompt: imagePrompt,
      camera_effect: validEffects.has(effect) ? effect : "zoom_in",
      character_ref: characterRef,
    };
  });

  await fs.mkdir(path.dirname(storyboardPath), { recursive: true });
  await fs.writeFile(
    storyboardPath,
    JSON.stringify(normalized, null, 2),
    "utf-8"
  );

  console.log(
    `[Director] Đã xuất storyboard.json (${normalized.length} cảnh) tại ${storyboardPath}`
  );
  return normalized;
}
