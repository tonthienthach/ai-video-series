import fs from "node:fs/promises";
import path from "node:path";
import ffmpeg from "fluent-ffmpeg";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

ffmpeg.setFfmpegPath(ffmpegStatic);
ffmpeg.setFfprobePath(ffprobeStatic.path);

const FPS = 30;
export const SCENE_PADDING_SECONDS = 0.3;

/**
 * Lấy thông tin stream bằng ffprobe.
 */
function probeFile(filePath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) return reject(err);
      resolve(metadata);
    });
  });
}

/**
 * Lấy chính xác độ dài (tính bằng giây) của file audio .mp3 bằng ffprobe.
 *
 * @param {string} audioPath
 * @returns {Promise<number>}
 */
export async function getAudioDuration(audioPath) {
  const metadata = await probeFile(audioPath);
  const duration = Number(metadata?.format?.duration || 0);
  if (!Number.isFinite(duration) || duration <= 0) {
    throw new Error(`Không xác định được thời lượng audio: ${audioPath}`);
  }
  return duration;
}

/**
 * Định dạng số giây thành timestamp chuẩn SRT: HH:MM:SS,mmm
 */
function formatSrtTimestamp(seconds) {
  const totalMs = Math.max(0, Math.round(seconds * 1000));
  const ms = totalMs % 1000;
  const totalSec = Math.floor(totalMs / 1000);
  const secs = totalSec % 60;
  const totalMin = Math.floor(totalSec / 60);
  const mins = totalMin % 60;
  const hours = Math.floor(totalMin / 60);

  return (
    `${String(hours).padStart(2, "0")}:` +
    `${String(mins).padStart(2, "0")}:` +
    `${String(secs).padStart(2, "0")},` +
    `${String(ms).padStart(3, "0")}`
  );
}

/**
 * Ngắt một đoạn văn bản thành các dòng có độ dài <= maxCharsPerLine theo ranh giới từ.
 */
function wrapTextToLines(text, maxCharsPerLine) {
  const words = text.trim().split(/\s+/).filter(Boolean);
  const lines = [];
  let currentLine = "";

  for (const word of words) {
    if (!currentLine) {
      currentLine = word;
    } else if (currentLine.length + 1 + word.length <= maxCharsPerLine) {
      currentLine += ` ${word}`;
    } else {
      lines.push(currentLine);
      currentLine = word;
    }
  }
  if (currentLine) {
    lines.push(currentLine);
  }
  return lines;
}

/**
 * Tách lời bình tiếng Việt thành các block phụ đề (tối đa 2 dòng/block)
 * ưu tiên ngắt tại dấu câu tự nhiên.
 */
function splitNarrationIntoBlocks(narration, maxCharsPerLine = 38) {
  const cleaned = String(narration || "").replace(/\s+/g, " ").trim();
  if (!cleaned) return [];

  // Tách theo dấu ngắt câu/ngắt ý tự nhiên
  const clauses = cleaned
    .split(/(?<=[.!?;,…])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);

  const blocks = [];
  for (const clause of clauses) {
    const lines = wrapTextToLines(clause, maxCharsPerLine);
    for (let i = 0; i < lines.length; i += 2) {
      blocks.push(lines.slice(i, i + 2).join("\n"));
    }
  }
  return blocks;
}

/**
 * Tạo file phụ đề .srt cho toàn tập khớp với thời lượng audio của từng cảnh.
 *
 * @param {Array<{narration: string, audioDuration: number, totalDuration?: number}>} sceneEntries
 * @param {string} srtPath
 * @param {object} [subtitleConfig]
 * @returns {Promise<string>} Đường dẫn file .srt đã tạo
 */
export async function generateEpisodeSrt(
  sceneEntries,
  srtPath,
  subtitleConfig = {}
) {
  const maxCharsPerLine = Number(subtitleConfig.max_chars_per_line || 38);
  const srtBlocks = [];
  let cueIndex = 1;
  let sceneOffset = 0;

  for (const entry of sceneEntries) {
    const audioDuration = Number(entry.audioDuration || 0);
    const totalDuration = Number(
      entry.totalDuration ?? audioDuration + SCENE_PADDING_SECONDS
    );
    const blocks = splitNarrationIntoBlocks(entry.narration, maxCharsPerLine);

    if (blocks.length > 0 && audioDuration > 0) {
      const weights = blocks.map((b) =>
        Math.max(1, b.replace(/\s+/g, "").length)
      );
      const totalWeight = weights.reduce((acc, w) => acc + w, 0);

      let cursor = sceneOffset;
      for (let i = 0; i < blocks.length; i++) {
        const isLast = i === blocks.length - 1;
        const sliceDuration = isLast
          ? sceneOffset + audioDuration - cursor
          : (audioDuration * weights[i]) / totalWeight;

        const startSec = cursor;
        const endSec = Math.max(startSec + 0.1, cursor + sliceDuration);

        srtBlocks.push(
          `${cueIndex}\n${formatSrtTimestamp(startSec)} --> ${formatSrtTimestamp(endSec)}\n${blocks[i]}`
        );
        cueIndex++;
        cursor = endSec;
      }
    }

    sceneOffset += totalDuration;
  }

  await fs.mkdir(path.dirname(srtPath), { recursive: true });
  await fs.writeFile(srtPath, srtBlocks.join("\n\n") + "\n", "utf-8");
  console.log(
    `[Editor] Đã tạo file phụ đề (${cueIndex - 1} dòng): ${srtPath}`
  );
  return srtPath;
}

/**
 * Xây dựng biểu thức zoompan của FFmpeg tương ứng với camera_effect.
 */
function buildZoompanFilter(cameraEffect, frames, width, height) {
  const denom = Math.max(1, frames - 1);
  let expr;

  switch (cameraEffect) {
    case "zoom_out":
      expr = `z='1.18-0.18*on/${denom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
      break;
    case "pan_left":
      expr = `z='1.15':x='(iw-iw/zoom)*(1-on/${denom})':y='ih/2-(ih/zoom/2)'`;
      break;
    case "pan_right":
      expr = `z='1.15':x='(iw-iw/zoom)*(on/${denom})':y='ih/2-(ih/zoom/2)'`;
      break;
    case "zoom_in":
    default:
      expr = `z='1+0.18*on/${denom}':x='iw/2-(iw/zoom/2)':y='ih/2-(ih/zoom/2)'`;
      break;
  }

  const aspectCrop =
    width > height
      ? `crop='min(iw,ih*16/9)':'min(ih,iw*9/16)'`
      : `crop='min(iw,ih*9/16)':'min(ih,iw*16/9)'`;

  return `${aspectCrop},scale=8000:-1,zoompan=${expr}:d=${frames}:fps=${FPS}:s=${width}x${height},setsar=1`;
}

/**
 * Tạo video chuyển động Ken Burns từ ảnh tĩnh + ghép audio trực tiếp trong 1 lệnh FFmpeg.
 *
 * @param {string} imagePath - Đường dẫn ảnh .png đầu vào
 * @param {string} audioPath - Đường dẫn file .mp3 đầu vào
 * @param {string} cameraEffect - "zoom_in" | "zoom_out" | "pan_left" | "pan_right"
 * @param {string} outputPath - Đường dẫn file .mp4 đầu ra (merged/scene_XXX.mp4)
 * @param {object} [options]
 * @param {number|string} [options.sceneId] - ID cảnh dùng để log
 * @param {string} [options.aspectRatio="9:16"] - "9:16" hoặc "16:9"
 * @param {boolean} [options.force=false] - Ghi đè nếu file đã tồn tại
 */
export async function createMotionClip(
  imagePath,
  audioPath,
  cameraEffect,
  outputPath,
  options = {}
) {
  const { sceneId = "?", aspectRatio = "9:16", force = false } = options;

  if (!force) {
    try {
      const stat = await fs.stat(outputPath);
      if (stat.size > 0) {
        console.log(
          `[Editor] Scene ${sceneId}: đã tồn tại ${path.basename(outputPath)} -> Bỏ qua.`
        );
        return { skipped: true, outputPath };
      }
    } catch {
      // File chưa tồn tại
    }
  }

  await fs.mkdir(path.dirname(outputPath), { recursive: true });

  const audioDuration = await getAudioDuration(audioPath);
  const totalDuration = audioDuration + SCENE_PADDING_SECONDS;
  const frames = Math.max(1, Math.ceil(totalDuration * FPS));

  const outWidth = aspectRatio === "16:9" ? 1280 : 720;
  const outHeight = aspectRatio === "16:9" ? 720 : 1280;
  const effect = cameraEffect || "zoom_in";
  const zoompanFilter = buildZoompanFilter(effect, frames, outWidth, outHeight);

  console.log(
    `[Editor] Scene ${sceneId}: tạo motion clip (${effect}, ${totalDuration.toFixed(2)}s, ${frames} frames)...`
  );

  await new Promise((resolve, reject) => {
    ffmpeg()
      .input(imagePath)
      .input(audioPath)
      .complexFilter([
        `[0:v]${zoompanFilter}[v]`,
        `[1:a]apad=pad_dur=${SCENE_PADDING_SECONDS}[a]`,
      ])
      .outputOptions([
        "-map",
        "[v]",
        "-map",
        "[a]",
        "-c:v",
        "libx264",
        "-preset",
        "veryfast",
        "-pix_fmt",
        "yuv420p",
        "-r",
        String(FPS),
        "-c:a",
        "aac",
        "-b:a",
        "192k",
        "-ar",
        "44100",
        "-ac",
        "2",
        "-t",
        totalDuration.toFixed(3),
      ])
      .output(outputPath)
      .on("end", resolve)
      .on("error", (err) =>
        reject(
          new Error(`FFmpeg lỗi khi tạo motion clip Scene ${sceneId}: ${err.message}`)
        )
      )
      .run();
  });

  console.log(
    `[Editor] Scene ${sceneId}: hoàn tất -> ${path.basename(outputPath)}`
  );
  return { skipped: false, outputPath };
}

/**
 * Tìm file nhạc nền đầu tiên trong thư mục assets/bgm/ (nếu có).
 */
export async function findBgmFile(bgmDir) {
  try {
    const entries = await fs.readdir(bgmDir);
    const audioFile = entries.find((name) =>
      /\.(mp3|wav|m4a|aac)$/i.test(name)
    );
    return audioFile ? path.join(bgmDir, audioFile) : null;
  } catch {
    return null;
  }
}

/**
 * Escape đường dẫn file .srt cho bộ lọc subtitles (libass) của FFmpeg trên Windows/POSIX.
 */
function escapeSrtPathForFfmpeg(filePath) {
  return path
    .resolve(filePath)
    .replace(/\\/g, "/")
    .replace(/:/g, "\\:")
    .replace(/'/g, "\\'");
}

/**
 * Tạo chuỗi force_style cho bộ lọc subtitles từ config/style_guide.json.
 */
function clampNumber(value, fallback, min, max) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function safeAssColor(value, fallback) {
  return /^&H[0-9A-Fa-f]{8}$/.test(String(value ?? "")) ? String(value) : fallback;
}

function safeFontName(value) {
  // Chỉ cho phép ký tự an toàn trong tên font để không thoát khỏi chuỗi force_style.
  const name = String(value ?? "").trim();
  return /^[\p{L}\p{N} _-]{1,64}$/u.test(name) ? name : "Arial";
}

function buildSubtitleForceStyle(subtitleConfig = {}) {
  const fontName = safeFontName(subtitleConfig.font_name || "Arial");
  const fontSize = clampNumber(subtitleConfig.font_size, 18, 6, 72);
  const primaryColor = safeAssColor(subtitleConfig.primary_color, "&H00FFFFFF");
  const outlineColor = safeAssColor(subtitleConfig.outline_color, "&H00000000");
  const outline = clampNumber(subtitleConfig.outline, 2, 0, 8);
  const marginV = clampNumber(subtitleConfig.margin_v, 45, 0, 300);

  return `FontName=${fontName},FontSize=${fontSize},PrimaryColour=${primaryColor},OutlineColour=${outlineColor},BorderStyle=1,Outline=${outline},Shadow=1,Alignment=2,MarginV=${marginV}`;
}

/**
 * Nối toàn bộ các cảnh trong merged/ thành file video cuối cùng,
 * hỗ trợ trộn nhạc nền BGM và burn phụ đề .srt (hardsub).
 *
 * @param {object} params
 * @param {Array<string>} params.mergedPaths - Danh sách đường dẫn file đã ghép theo đúng thứ tự
 * @param {string} params.outputPath - Đường dẫn file final.mp4
 * @param {string|null} [params.bgmPath] - Đường dẫn file nhạc nền (tùy chọn)
 * @param {number} [params.bgmVolume=0.15] - Âm lượng nhạc nền (0.0 - 1.0)
 * @param {string|null} [params.srtPath] - Đường dẫn file .srt để burn hardsub (tùy chọn)
 * @param {object} [params.subtitleConfig] - Cấu hình subtitle từ style_guide.json
 */
export async function concatScenes({
  mergedPaths,
  outputPath,
  bgmPath = null,
  bgmVolume = 0.15,
  srtPath = null,
  subtitleConfig = {},
}) {
  if (!mergedPaths || mergedPaths.length === 0) {
    throw new Error("Không có cảnh nào để nối thành video cuối cùng.");
  }

  await fs.mkdir(path.dirname(outputPath), { recursive: true });
  const concatListPath = path.join(
    path.dirname(outputPath),
    "concat_list.txt"
  );

  const listContent = mergedPaths
    .map((p) => `file '${path.resolve(p).replace(/\\/g, "/").replace(/'/g, "'\\''")}'`)
    .join("\n");

  await fs.writeFile(concatListPath, listContent, "utf-8");

  const burnSub = Boolean(srtPath && subtitleConfig?.enabled !== false);
  const infoParts = [];
  if (bgmPath) infoParts.push(`BGM: ${path.basename(bgmPath)}, vol=${bgmVolume}`);
  if (burnSub) infoParts.push(`Hardsub: ${path.basename(srtPath)}`);

  console.log(
    `[Editor] Đang nối ${mergedPaths.length} cảnh thành ${path.basename(outputPath)}${
      infoParts.length ? ` (${infoParts.join(" | ")})` : ""
    }...`
  );

  try {
    await new Promise((resolve, reject) => {
      const cmd = ffmpeg()
        .input(concatListPath)
        .inputOptions(["-f", "concat", "-safe", "0"]);

      if (bgmPath) {
        cmd.input(bgmPath).inputOptions(["-stream_loop", "-1"]);
      }

      const filters = [];
      let videoMap = "0:v";
      let audioMap = "0:a";

      if (burnSub) {
        const escapedSrt = escapeSrtPathForFfmpeg(srtPath);
        const forceStyle = buildSubtitleForceStyle(subtitleConfig);
        filters.push(
          `[0:v]subtitles='${escapedSrt}':force_style='${forceStyle}'[vout]`
        );
        videoMap = "[vout]";
      }

      if (bgmPath) {
        filters.push(`[1:a]volume=${bgmVolume}[bgm]`);
        filters.push(
          `[0:a][bgm]amix=inputs=2:duration=first:dropout_transition=2[aout]`
        );
        audioMap = "[aout]";
      }

      if (filters.length > 0) {
        cmd.complexFilter(filters);
      }

      const outputOptions = ["-map", videoMap, "-map", audioMap];

      if (burnSub) {
        outputOptions.push(
          "-c:v",
          "libx264",
          "-preset",
          "veryfast",
          "-pix_fmt",
          "yuv420p"
        );
      } else {
        outputOptions.push("-c:v", "copy");
      }

      if (bgmPath) {
        outputOptions.push("-c:a", "aac", "-b:a", "192k", "-shortest");
      } else {
        outputOptions.push("-c:a", "copy");
      }

      cmd
        .outputOptions(outputOptions)
        .output(outputPath)
        .on("end", resolve)
        .on("error", (err) =>
          reject(new Error(`FFmpeg lỗi khi nối video cuối: ${err.message}`))
        )
        .run();
    });
  } finally {
    await fs.rm(concatListPath, { force: true });
  }

  console.log(`[Editor] Xuất bản thành công: ${outputPath}`);
  return outputPath;
}
