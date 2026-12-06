import { GoogleGenAI, Type } from "@google/genai";

const SCORE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    total_score: { type: Type.INTEGER },
    verdict: {
      type: Type.STRING,
      enum: ["READY_FOR_PREPARE", "NEEDS_ADAPTATION"],
    },
    breakdown: {
      type: Type.OBJECT,
      properties: {
        pacing: { type: Type.INTEGER },
        narrative_flow: { type: Type.INTEGER },
        visual_stillness: { type: Type.INTEGER },
        character_consistency: { type: Type.INTEGER },
        tts_readability: { type: Type.INTEGER },
      },
      required: [
        "pacing",
        "narrative_flow",
        "visual_stillness",
        "character_consistency",
        "tts_readability",
      ],
    },
    estimated_shots: { type: Type.INTEGER },
    estimated_duration_minutes: { type: Type.NUMBER },
    warnings: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    suggestions: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    "total_score",
    "verdict",
    "breakdown",
    "estimated_shots",
    "estimated_duration_minutes",
    "warnings",
    "suggestions",
  ],
};

/**
 * Chấm điểm kịch bản theo Rubric 100 điểm cho thể loại Truyện kể Ken Burns + TTS.
 */
export async function evaluateScriptScore({
  scriptContent,
  styleGuide = {},
  characters = {},
  geminiApiKey,
}) {
  const apiKey = geminiApiKey || process.env.GEMINI_API_KEY;
  if (!apiKey || apiKey === "your_gemini_api_key_here") {
    throw new Error("Thiếu GEMINI_API_KEY để chấm điểm kịch bản.");
  }
  if (!scriptContent || !scriptContent.trim()) {
    throw new Error("Nội dung kịch bản đang rỗng.");
  }

  const ai = new GoogleGenAI({ apiKey });
  const systemInstruction = `Bạn là Biên tập viên Cấp cao (Script Reviewer) chuyên chấm điểm kịch bản cho hệ thống làm video Truyện Kể (ảnh tĩnh Ken Burns + giọng đọc AI TTS).

Chấm điểm kịch bản theo 5 tiêu chí (mỗi tiêu chí tối đa 20 điểm, tổng 100 điểm):
1. pacing (0-20): Nhịp độ shot. Trừ điểm nặng nếu có nhiều câu thoại ngắn 2-5 chữ rời rạc gây cắt cảnh giật (< 4 giây/shot). Lý tưởng là 10-18 giây/shot.
2. narrative_flow (0-20): Tỷ lệ Narrator dẫn chuyện (~70%) so với thoại đắt giá (~30%), mạch kể giàu hình ảnh và cảm xúc.
3. visual_stillness (0-20): Tính khả thi khi thể hiện bằng ảnh tĩnh (tránh cảnh đánh đấm/di chuyển liên hoàn không có khung hình tĩnh rõ ràng).
4. character_consistency (0-20): Tên nhân vật trong kịch bản có khớp với danh sách characters đã khai báo (${Object.keys(characters).join(", ") || "Narrator"}) không.
5. tts_readability (0-20): Câu văn tiếng Việt rõ ràng, dấu ngắt nghỉ tự nhiên, không dính ghi chú sân khấu thừa.

Nếu total_score >= 75 thì verdict = "READY_FOR_PREPARE", ngược lại "NEEDS_ADAPTATION".`;

  const candidateModels = [
    process.env.GEMINI_DIRECTOR_MODEL || "gemini-3.5-flash-lite",
    "gemini-2.5-flash-lite",
    "gemini-3.5-flash",
  ];

  let lastErr;
  for (const modelName of candidateModels) {
    try {
      const response = await ai.models.generateContent({
        model: modelName,
        contents: `Style Guide: ${JSON.stringify(styleGuide)}\nCharacters: ${Object.keys(characters).join(", ")}\n\nKịch bản cần chấm:\n${scriptContent}`,
        config: {
          systemInstruction,
          responseMimeType: "application/json",
          responseSchema: SCORE_SCHEMA,
          temperature: 0.2,
        },
      });
      return JSON.parse(response.text);
    } catch (err) {
      lastErr = err;
      const msg = String(err?.message || "");
      if (!/404|503|429|UNAVAILABLE|high demand/i.test(msg)) {
        throw err;
      }
    }
  }
  throw lastErr || new Error("Không thể chấm điểm kịch bản.");
}
