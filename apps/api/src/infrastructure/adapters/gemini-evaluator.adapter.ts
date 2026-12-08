import { BadGatewayException, BadRequestException, Injectable } from "@nestjs/common";
import { GoogleGenAI, Type } from "@google/genai";
import {
  ScriptEvaluatorPort,
  EvaluateScriptInput,
} from "../../domain/ports/script-evaluator.port";
import { ScriptEvaluation } from "../../domain/entities/evaluation.entity";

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
    warnings: { type: Type.ARRAY, items: { type: Type.STRING } },
    suggestions: { type: Type.ARRAY, items: { type: Type.STRING } },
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

@Injectable()
export class GeminiEvaluatorAdapter implements ScriptEvaluatorPort {
  async evaluate(input: EvaluateScriptInput): Promise<ScriptEvaluation> {
    const apiKey = input.geminiApiKey || process.env.GEMINI_API_KEY;
    if (!apiKey || apiKey === "your_gemini_api_key_here") {
      throw new BadRequestException("Thiếu GEMINI_API_KEY để chấm điểm kịch bản.");
    }
    if (!input.scriptContent?.trim()) {
      throw new BadRequestException("Nội dung kịch bản đang rỗng.");
    }

    const ai = new GoogleGenAI({ apiKey });
    const charList = Object.keys(input.characters || {}).join(", ") || "Narrator";
    const systemInstruction = `Bạn là Biên tập viên Cấp cao chuyên chấm điểm kịch bản cho hệ thống làm video Truyện Kể (ảnh tĩnh Ken Burns + giọng đọc AI TTS).

Chấm điểm kịch bản theo 5 tiêu chí (mỗi tiêu chí tối đa 20 điểm, tổng 100 điểm):
1. pacing (0-20): Nhịp độ shot. Trừ điểm nặng nếu có nhiều câu thoại ngắn 2-5 chữ rời rạc gây cắt cảnh giật (< 4 giây/shot). Lý tưởng 10-18 giây/shot.
2. narrative_flow (0-20): Tỷ lệ Narrator dẫn chuyện (~70%) so với thoại đắt giá (~30%).
3. visual_stillness (0-20): Tính khả thi khi thể hiện bằng ảnh tĩnh Ken Burns.
4. character_consistency (0-20): Tên nhân vật có khớp với danh sách characters (${charList}) không.
5. tts_readability (0-20): Câu văn tiếng Việt rõ ràng, dấu ngắt nghỉ tự nhiên, không ghi chú sân khấu thừa.

Nếu total_score >= 75 thì verdict = "READY_FOR_PREPARE", ngược lại "NEEDS_ADAPTATION".`;

    const candidateModels = [
      process.env.GEMINI_DIRECTOR_MODEL || "gemini-3.5-flash-lite",
      "gemini-2.5-flash-lite",
      "gemini-3.5-flash",
    ];

    let lastErr: unknown;
    for (const modelName of candidateModels) {
      try {
        const response = await ai.models.generateContent({
          model: modelName,
          contents: `Style Guide: ${JSON.stringify(input.styleGuide || {})}\nCharacters: ${charList}\n\nKịch bản cần chấm:\n${input.scriptContent}`,
          config: {
            systemInstruction,
            responseMimeType: "application/json",
            responseSchema: SCORE_SCHEMA,
            temperature: 0.2,
          },
        });
        return this.normalize(JSON.parse(response.text || "{}"));
      } catch (err: any) {
        lastErr = err;
        const msg = String(err?.message || "");
        if (!/404|503|429|UNAVAILABLE|high demand/i.test(msg)) {
          throw err;
        }
      }
    }
    throw new BadGatewayException(
      `Không thể chấm điểm kịch bản: ${
        lastErr instanceof Error ? lastErr.message : "lỗi không xác định"
      }`
    );
  }

  /**
   * Không tin điểm tổng/verdict do LLM tự khai: kẹp từng tiêu chí về 0-20,
   * tính lại tổng và verdict bằng code.
   */
  private normalize(raw: any): ScriptEvaluation {
    const keys = [
      "pacing",
      "narrative_flow",
      "visual_stillness",
      "character_consistency",
      "tts_readability",
    ] as const;
    const breakdown: Record<string, number> = {};
    for (const k of keys) {
      const n = Number(raw?.breakdown?.[k]);
      if (!Number.isFinite(n)) {
        throw new BadGatewayException("Kết quả chấm điểm không hợp lệ, vui lòng thử lại.");
      }
      breakdown[k] = Math.min(20, Math.max(0, Math.round(n)));
    }
    const total = keys.reduce((sum, k) => sum + breakdown[k], 0);
    return {
      ...raw,
      breakdown,
      total_score: total,
      verdict: total >= 75 ? "READY_FOR_PREPARE" : "NEEDS_ADAPTATION",
      warnings: Array.isArray(raw?.warnings) ? raw.warnings : [],
      suggestions: Array.isArray(raw?.suggestions) ? raw.suggestions : [],
    } as ScriptEvaluation;
  }
}
