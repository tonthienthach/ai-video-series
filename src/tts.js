import fs from "node:fs";
import fsp from "node:fs/promises";
import path from "node:path";
import pLimit from "p-limit";
import { MsEdgeTTS, OUTPUT_FORMAT } from "msedge-tts";
import { env } from "./credentials.js";

const VBEE_TTS_ENDPOINT = "https://vbee.vn/api/v1/tts";
// Microsoft Edge TTS thường ngắt kết nối nếu mở nhiều WebSocket song song từ cùng 1 IP
const edgeQueue = pLimit(1);

// Ký tự điều khiển (trừ tab/xuống dòng) làm hỏng SSML.
const CONTROL_CHARS = new RegExp("[" + String.fromCharCode(0) + "-" + String.fromCharCode(8) + String.fromCharCode(11) + String.fromCharCode(12) + String.fromCharCode(14) + "-" + String.fromCharCode(31) + String.fromCharCode(127) + "]", "g");

/**
 * Chuẩn hoá văn bản trước khi đưa vào SSML của Edge TTS:
 *  - NFC: văn bản copy từ Word/macOS có thể ở dạng NFD (dấu tách rời) làm TTS đọc sai.
 *  - bỏ ký tự điều khiển.
 *  - escape XML: msedge-tts chèn thẳng text vào <speak>, ký tự như & < > làm hỏng SSML.
 */
export function prepareSpeechText(text) {
  return String(text ?? "")
    .normalize("NFC")
    .replace(CONTROL_CHARS, " ")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;");
}

/** File audio hợp lệ phải có kích thước tối thiểu (tránh file rỗng/cụt được coi là "đã xong"). */
const MIN_AUDIO_BYTES = 1024;

async function assertAudioFile(filePath) {
  const stat = await fsp.stat(filePath);
  if (stat.size < MIN_AUDIO_BYTES) {
    throw new Error(`Audio quá nhỏ (${stat.size} bytes), có thể bị cắt cụt.`);
  }
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

let sharedEdgeClient = null;
let sharedEdgeVoice = null;

async function getSharedEdgeClient(voice) {
  if (!sharedEdgeClient) {
    sharedEdgeClient = new MsEdgeTTS();
    sharedEdgeVoice = null;
  }
  if (sharedEdgeVoice !== voice) {
    await sharedEdgeClient.setMetadata(
      voice,
      OUTPUT_FORMAT.AUDIO_24KHZ_96KBITRATE_MONO_MP3
    );
    sharedEdgeVoice = voice;
  }
  return sharedEdgeClient;
}

function resetSharedEdgeClient() {
  if (sharedEdgeClient) {
    try {
      sharedEdgeClient.close();
    } catch {
      // ignore
    }
    sharedEdgeClient = null;
    sharedEdgeVoice = null;
  }
}

export function closeTtsClients() {
  resetSharedEdgeClient();
}

/**
 * Tạo giọng đọc tiếng Việt bằng Microsoft Edge TTS (miễn phí).
 * Tái sử dụng 1 kết nối WebSocket dùng chung để tránh bị Microsoft throttle khi tạo nhiều cảnh.
 */
async function synthesizeWithEdge({ text, outputPath, voice, rate, pitch }) {
  const selectedVoice =
    voice || env("EDGE_VOICE") || "vi-VN-HoaiMyNeural";
  const selectedRate = rate ?? env("EDGE_RATE") ?? "+0%";
  const selectedPitch = pitch ?? env("EDGE_PITCH") ?? "+0Hz";

  const maxAttempts = 6;
  let lastError;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      const tts = await getSharedEdgeClient(selectedVoice);

      // Ở 2 lần thử cuối, fallback về rate/pitch mặc định phòng trường hợp Edge TTS từ chối prosody cực đoan
      const useFallbackProsody = attempt >= maxAttempts - 1;
      if (useFallbackProsody && (selectedRate !== "+0%" || selectedPitch !== "+0Hz")) {
        console.warn(
          `[TTS] Cảnh báo: dùng rate/pitch mặc định thay cho ${selectedRate}/${selectedPitch} (giọng nhân vật có thể không còn khác biệt).`
        );
      }
      const { audioStream } = tts.toStream(prepareSpeechText(text), {
        rate: useFallbackProsody ? "+0%" : selectedRate,
        pitch: useFallbackProsody ? "+0Hz" : selectedPitch,
      });

      await fsp.mkdir(path.dirname(outputPath), { recursive: true });

      const partPath = `${outputPath}.part`;
      await new Promise((resolve, reject) => {
        const writeStream = fs.createWriteStream(partPath);
        const fail = (err) => {
          writeStream.destroy();
          reject(err);
        };
        audioStream.on("error", fail);
        writeStream.on("error", fail);
        writeStream.on("finish", resolve);
        audioStream.pipe(writeStream);
      });
      await assertAudioFile(partPath);
      await fsp.rename(partPath, outputPath);
      // Giãn cách 2.5s giữa các request Edge TTS để tránh bị Microsoft ngắt kết nối do rate-limit
      await sleep(2500);
      return;
    } catch (err) {
      lastError = err;
      resetSharedEdgeClient();
      await fsp.rm(outputPath, { force: true }).catch(() => {});
      await fsp.rm(`${outputPath}.part`, { force: true }).catch(() => {});
      if (attempt < maxAttempts) {
        const delayMs = attempt * 3000;
        console.warn(
          `[TTS] Edge TTS lỗi lần ${attempt}/${maxAttempts} (${err.message}), thử lại sau ${delayMs / 1000}s...`
        );
        await sleep(delayMs);
      }
    }
  }

  throw lastError;
}

/**
 * Tạo giọng đọc tiếng Việt bằng Vbee TTS API (có polling chờ hoàn tất).
 *
 * @param {object} params
 * @param {string} params.text - Nội dung cần đọc
 * @param {string} params.outputPath - Đường dẫn file .mp3 đầu ra
 * @param {string} [params.voiceCode] - Mã giọng Vbee (vd: hn_female_ngochuyen_full_48k-fhg)
 * @param {number} [params.speedRate] - Tốc độ đọc (mặc định 1.0)
 */
async function synthesizeWithVbee({ text, outputPath, voiceCode, speedRate }) {
  const token = env("VBEE_API_TOKEN");
  const appId = env("VBEE_APP_ID");

  if (!token || token === "your_vbee_api_token_here") {
    throw new Error("Thiếu VBEE_API_TOKEN trong file .env.");
  }
  if (!appId || appId === "your_vbee_app_id_here") {
    throw new Error("Thiếu VBEE_APP_ID trong file .env.");
  }

  const selectedVoice =
    voiceCode ||
    env("VBEE_VOICE_CODE") ||
    "hn_female_ngochuyen_full_48k-fhg";
  const speed = Number(speedRate ?? env("VBEE_SPEED_RATE") ?? 1.0);

  const createRes = await fetch(VBEE_TTS_ENDPOINT, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: JSON.stringify({
      app_id: appId,
      response_type: "indirect",
      input_text: text,
      voice_code: selectedVoice,
      audio_type: "mp3",
      speed_rate: speed,
    }),
  });

  if (!createRes.ok) {
    const errText = await createRes.text();
    throw new Error(`Vbee API lỗi (${createRes.status}): ${errText}`);
  }

  const createData = await createRes.json();
  const requestId = createData?.result?.request_id;
  if (!requestId) {
    throw new Error(
      `Vbee API không trả về request_id: ${JSON.stringify(createData)}`
    );
  }

  // Polling trạng thái cho đến khi SUCCESS hoặc timeout
  const maxAttempts = 40;
  const pollIntervalMs = 1500;
  let audioUrl = null;

  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    await sleep(pollIntervalMs);

    const statusRes = await fetch(`${VBEE_TTS_ENDPOINT}/${requestId}`, {
      method: "GET",
      headers: {
        Authorization: `Bearer ${token}`,
      },
    });

    if (!statusRes.ok) {
      const errText = await statusRes.text();
      throw new Error(
        `Vbee polling lỗi (${statusRes.status}): ${errText}`
      );
    }

    const statusData = await statusRes.json();
    const status = statusData?.result?.status;

    if (status === "SUCCESS") {
      audioUrl = statusData?.result?.audio_link;
      break;
    }

    if (status === "FAILURE" || status === "ERROR") {
      throw new Error(
        `Vbee xử lý thất bại (request_id=${requestId}): ${JSON.stringify(statusData)}`
      );
    }
  }

  if (!audioUrl) {
    throw new Error(
      `Vbee timeout sau ${(maxAttempts * pollIntervalMs) / 1000}s (request_id=${requestId}).`
    );
  }

  const audioRes = await fetch(audioUrl);
  if (!audioRes.ok) {
    throw new Error(
      `Không thể tải file audio từ Vbee (${audioRes.status}): ${audioUrl}`
    );
  }

  const arrayBuffer = await audioRes.arrayBuffer();
  await fsp.mkdir(path.dirname(outputPath), { recursive: true });
  await fsp.writeFile(outputPath, Buffer.from(arrayBuffer));
}

/**
 * Xác định voice_code phù hợp cho nhân vật theo provider.
 */
function resolveVoiceForScene(provider, characterRef, characters = {}) {
  const charConfig = characterRef ? characters[characterRef] : null;

  if (provider === "vbee") {
    return {
      voice:
        charConfig?.vbee_voice_code ||
        (charConfig?.voice_code && !charConfig.voice_code.includes("Neural")
          ? charConfig.voice_code
          : null) ||
        env("VBEE_VOICE_CODE") ||
        "hn_female_ngochuyen_full_48k-fhg",
      rate: undefined,
      pitch: undefined,
    };
  }

  // Provider "edge"
  return {
    voice:
      (charConfig?.voice_code && charConfig.voice_code.includes("Neural")
        ? charConfig.voice_code
        : null) ||
      env("EDGE_VOICE") ||
      "vi-VN-HoaiMyNeural",
    rate: charConfig?.rate,
    pitch: charConfig?.pitch,
  };
}

/**
 * Mô tả giọng sẽ dùng cho một cảnh (provider, voice, rate, pitch).
 * Dùng cả khi tạo audio lẫn khi tính khoá manifest, để hai nơi luôn nhất quán.
 */
export function describeSceneVoice({ scene, characters = {}, styleGuide = {} }) {
  const provider = (env("TTS_PROVIDER") || styleGuide.tts_provider || "edge")
    .toLowerCase()
    .trim();
  const { voice, rate, pitch } = resolveVoiceForScene(
    provider,
    scene.character_ref,
    characters
  );
  return { provider, voice, rate, pitch };
}

/**
 * Tạo file giọng đọc .mp3 cho một cảnh.
 *
 * @param {object} params
 * @param {object} params.scene - Đối tượng cảnh từ storyboard.json
 * @param {string} params.outputPath - Đường dẫn file .mp3 đầu ra
 * @param {object} [params.characters] - Map nhân vật từ config/characters.json
 * @param {object} [params.styleGuide] - Cấu hình style_guide.json
 * @param {boolean} [params.force=false] - Ghi đè nếu file đã tồn tại
 * @returns {Promise<{skipped: boolean, outputPath: string, provider: string}>}
 */
export async function generateSceneAudio({
  scene,
  outputPath,
  characters = {},
  styleGuide = {},
  force = false,
}) {
  if (!force) {
    try {
      const stat = await fsp.stat(outputPath);
      if (stat.size > 0) {
        console.log(
          `[TTS] Scene ${scene.scene_id}: đã tồn tại ${path.basename(outputPath)} -> Bỏ qua.`
        );
        return { skipped: true, outputPath, provider: "cached" };
      }
    } catch {
      // File chưa tồn tại
    }
  }

  const { provider, voice, rate, pitch } = describeSceneVoice({
    scene,
    characters,
    styleGuide,
  });

  if (!scene.narration || !scene.narration.trim()) {
    throw new Error(`Scene ${scene.scene_id} không có nội dung narration.`);
  }

  console.log(
    `[TTS] Scene ${scene.scene_id} (${provider} | voice=${voice}${rate ? ` rate=${rate}` : ""}${pitch ? ` pitch=${pitch}` : ""}): đang tạo audio...`
  );

  if (provider === "vbee") {
    await synthesizeWithVbee({
      text: scene.narration,
      outputPath,
      voiceCode: voice,
    });
  } else if (provider === "edge") {
    await edgeQueue(() =>
      synthesizeWithEdge({
        text: scene.narration,
        outputPath,
        voice,
        rate,
        pitch,
      })
    );
  } else {
    throw new Error(
      `TTS_PROVIDER không hợp lệ: "${provider}". Chỉ hỗ trợ "edge" hoặc "vbee".`
    );
  }

  console.log(
    `[TTS] Scene ${scene.scene_id}: hoàn tất -> ${path.basename(outputPath)}`
  );
  return { skipped: false, outputPath, provider };
}
