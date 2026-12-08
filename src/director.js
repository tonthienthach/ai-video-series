import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { GoogleGenAI, Type } from "@google/genai";
import { env } from "./credentials.js";
import { hashOf } from "./manifest.js";

// Thư mục gốc repo: không phụ thuộc process.cwd() (API chạy từ apps/api).
const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

const STORYBOARD_SCHEMA = {
  type: Type.ARRAY,
  description: "Danh sách các shot/cảnh trong phân đoạn video theo thứ tự thời gian",
  items: {
    type: Type.OBJECT,
    properties: {
      scene_id: {
        type: Type.INTEGER,
        description: "Số thứ tự shot bắt đầu từ 1",
      },
      narration: {
        type: Type.STRING,
        description:
          "Lời thoại nguyên văn của nhân vật hoặc lời dẫn chuyện tiếng Việt chuẩn chính tả, ngắt nghỉ tự nhiên để TTS đọc mượt mà",
      },
      image_prompt: {
        type: Type.STRING,
        description:
          "Prompt tiếng Anh chi tiết để tạo ảnh tĩnh (bao gồm góc máy, bối cảnh, ánh sáng, mô tả nhân vật nếu có và phong cách từ style_guide)",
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
          "Tên nhân vật nói hoặc nhân vật trung tâm khớp với characters.json (ví dụ: Aria Voss, Kael Ren, Marcus Hale, The Observer, Elias Ward, Noah Chen, Narrator)",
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

async function callGeminiWithFallback(ai, systemInstruction, userPrompt) {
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
        if (attempt === 1 && modelName !== candidateModels[0]) {
          console.log(`[Director] Chuyển sang model dự phòng: ${modelName}...`);
        }
        const response = await ai.models.generateContent({
          model: modelName,
          contents: userPrompt,
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: STORYBOARD_SCHEMA,
            temperature: 0.4,
          },
        });
        const rawText = response.text;
        if (!rawText) {
          throw new Error("Gemini không trả về nội dung JSON hợp lệ.");
        }
        const parsed = JSON.parse(rawText);
        if (!Array.isArray(parsed) || parsed.length === 0) {
          throw new Error("Storyboard trả về rỗng hoặc không đúng định dạng mảng.");
        }
        return parsed;
      } catch (err) {
        lastErr = err;
        const msg = String(err?.message || "");
        const isNotFound = err?.status === 404 || /404|NOT_FOUND/i.test(msg);
        if (isNotFound) {
          console.warn(
            `[Director] Model ${modelName} không khả dụng (404), thử model khác...`
          );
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
          console.warn(
            `[Director] ${modelName} vẫn quá tải, thử model dự phòng...`
          );
          break;
        }
        throw err;
      }
    }
  }

  throw lastErr || new Error("Không thể gọi Gemini Director API.");
}

/**
 * Tách kịch bản dài theo từng mục `## Cảnh ...` để giữ nguyên toàn bộ lời thoại & hành động.
 */
function splitScreenplayIntoScenes(scriptContent) {
  // Nếu có mục "# 5. Kịch bản chi tiết", chỉ phân cảnh từ mục này trở đi
  const detailMatch = scriptContent.match(/^#\s*\d+\.\s*Kịch bản chi tiết[^\n]*/m);
  const body = detailMatch
    ? scriptContent.slice(detailMatch.index)
    : scriptContent;

  const sceneRegex = /^##\s+Cảnh\s+\d+[^\n]*/gm;
  const matches = [...body.matchAll(sceneRegex)];

  if (matches.length <= 1) {
    return [scriptContent];
  }

  const chunks = [];
  for (let i = 0; i < matches.length; i++) {
    const start = matches[i].index;
    const end = i + 1 < matches.length ? matches[i + 1].index : body.length;
    const chunk = body.slice(start, end).trim();
    if (chunk) chunks.push(chunk);
  }
  return chunks;
}

/** Tăng số này khi đổi prompt/logic của Director để storyboard cũ được tạo lại. */
const DIRECTOR_VERSION = 1;

async function readOptionalDoc(relPath) {
  if (!relPath) return "";
  try {
    return await fs.readFile(path.resolve(REPO_ROOT, relPath), "utf-8");
  } catch {
    return "";
  }
}

/**
 * Khoá nội dung của storyboard: hash mọi đầu vào ảnh hưởng tới kết quả Director.
 * Sửa kịch bản, đổi style hay thay nhân vật -> khoá đổi -> storyboard được tạo lại.
 */
export async function computeStoryboardInputsHash({
  scriptPath,
  styleGuide = {},
  characters = {},
}) {
  const script = await fs.readFile(scriptPath, "utf-8");
  const [styleDoc, bible] = await Promise.all([
    readOptionalDoc(styleGuide.style_doc),
    readOptionalDoc(styleGuide.character_bible),
  ]);
  const lockedCharacters = Object.fromEntries(
    Object.entries(characters || {}).map(([name, c]) => [
      name,
      { description: c?.description, visual_lock: c?.visual_lock },
    ])
  );
  return hashOf({
    v: DIRECTOR_VERSION,
    script: script.normalize("NFC"),
    style: {
      visual_style: styleGuide.visual_style,
      prompt_suffix: styleGuide.prompt_suffix,
      negative_constraints: styleGuide.negative_constraints,
      strict_character_lock: Boolean(styleGuide.strict_character_lock),
    },
    styleDoc,
    bible,
    characters: lockedCharacters,
  });
}

/**
 * Tạo hoặc tải lại storyboard.json từ kịch bản thô bằng Gemini.
 * Hỗ trợ tách từng Cảnh lớn thành nhiều shot chi tiết để đảm bảo đủ thời lượng kịch bản.
 *
 * @param {object} params
 * @param {string} params.scriptPath - Đường dẫn file kịch bản .txt hoặc .md
 * @param {string} params.storyboardPath - Đường dẫn file storyboard.json đầu ra
 * @param {object} params.styleGuide - Nội dung config style JSON
 * @param {object} params.characters - Nội dung config characters JSON
 * @returns {Promise<Array<object>>} Danh sách các shot đã phân tích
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

  const apiKey = env("GEMINI_API_KEY");
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    throw new Error(
      "Thiếu GEMINI_API_KEY trong file .env. Vui lòng cấu hình trước khi chạy."
    );
  }

  const scriptContent = await fs.readFile(scriptPath, "utf-8");
  if (!scriptContent.trim()) {
    throw new Error(`File kịch bản rỗng: ${scriptPath}`);
  }

  const ai = new GoogleGenAI({ apiKey });

  let styleDocSection = "";
  if (styleGuide.style_doc) {
    try {
      const docAbsPath = path.resolve(REPO_ROOT, styleGuide.style_doc);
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
        REPO_ROOT,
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

  const sceneChunks = splitScreenplayIntoScenes(scriptContent);
  const isMultiSceneScreenplay = sceneChunks.length > 1;

  console.log(
    `[Director] Đang phân tích kịch bản (${
      isMultiSceneScreenplay
        ? `${sceneChunks.length} Cảnh lớn -> tách chi tiết từng shot`
        : path.basename(scriptPath)
    })...`
  );

  const systemInstruction = `Bạn là Đạo diễn Hình ảnh & Biên kịch AI chuyên nghiệp.
Nhiệm vụ của bạn là chuyển đổi kịch bản văn bản thành danh sách các shot (phân cảnh hình ảnh + lời đọc) chi tiết để dựng thành phim hoàn chỉnh.

Quy tắc bắt buộc:
1. ${
    isMultiSceneScreenplay
      ? `TUYỆT ĐỐI KHÔNG TÓM TẮT KỊCH BẢN! Phải giữ nguyên 100% toàn bộ từng câu thoại trong phần "Lời thoại", đồng thời chuyển hóa đầy đủ phần "Hình ảnh và hành động" thành lời dẫn chuyện (character_ref = "Narrator") giàu cảm xúc điện ảnh để đủ thời lượng 8-10 phút cho cả tập. Mỗi lượt thoại hoặc mỗi nhịp hành động (1-2 câu, ~6-12 giây đọc) tách thành 1 shot riêng.`
      : `"narration": Giữ nguyên ý nghĩa kịch bản, viết tiếng Việt chuẩn chính tả, dùng dấu phẩy (,), dấu chấm (.), dấu ba chấm (...) hợp lý để bộ đọc TTS ngắt nghỉ tự nhiên.`
  } Không viết tên nhân vật hay ghi chú sân khấu (như "ARIA:", "[cười]") vào đầu narration.
2. "image_prompt": Viết bằng tiếng Anh, mô tả chi tiết khung hình, góc máy (wide establishing shot, medium shot, close-up, low-angle, over-the-shoulder...), ánh sáng, biểu cảm và hành động nhân vật. Luôn lồng ghép phong cách: "${styleGuide.visual_style}".${
    styleGuide.negative_constraints
      ? ` Tuyệt đối tránh: ${styleGuide.negative_constraints}.`
      : ""
  } Nếu cảnh có nhân vật trong danh sách characters, BẮT BUỘC giữ nguyên 100% đặc điểm nhận dạng theo "visual_lock" / "description" của nhân vật đó.
3. "camera_effect": Chọn đúng 1 trong 4 giá trị ("zoom_in", "zoom_out", "pan_left", "pan_right"), xen kẽ đa dạng giữa các shot liên tiếp.
4. "character_ref": Ghi đúng tên key nhân vật trong characters.json đang nói hoặc làm trung tâm (ví dụ với Outpost-17: CHỈ HUY TRẠM -> "Elias Ward", NHÂN VIÊN RADAR -> "Noah Chen", GIỌNG NÓI BÍ ẨN / KẺ QUAN SÁT -> "The Observer", ARIA -> "Aria Voss", MARCUS HALE / HALE -> "Marcus Hale", KAEL -> "Kael Ren"; lời dẫn chuyện -> "Narrator").${styleDocSection}`;

  const rawAllScenes = [];
  for (let i = 0; i < sceneChunks.length; i++) {
    const chunk = sceneChunks[i];
    if (isMultiSceneScreenplay) {
      const titleLine = chunk.split("\n")[0];
      console.log(
        `[Director] Đang phân tách chi tiết (${i + 1}/${sceneChunks.length}): ${titleLine}...`
      );
    }

    const userPrompt = `Dưới đây là thông tin cấu hình và nội dung kịch bản cần phân cảnh:

### Style Guide:
${JSON.stringify(styleGuide, null, 2)}

### Characters:
${JSON.stringify(characters, null, 2)}

### Nội dung kịch bản${isMultiSceneScreenplay ? ` (Phân đoạn ${i + 1}/${sceneChunks.length})` : ""}:
${chunk}`;

    const chunkScenes = await callGeminiWithFallback(
      ai,
      systemInstruction,
      userPrompt
    );
    rawAllScenes.push(...chunkScenes);
  }

  const validEffects = new Set(["zoom_in", "zoom_out", "pan_left", "pan_right"]);

  // Chuẩn hóa scene_id tuần tự từ 1 và khóa tạo hình nhân vật (anti-drift)
  const normalized = rawAllScenes.map((scene, idx) => {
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
      scene_id: idx + 1,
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
    `[Director] Đã xuất storyboard.json (${normalized.length} shots) tại ${storyboardPath}`
  );
  return normalized;
}
