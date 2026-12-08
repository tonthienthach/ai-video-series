import fs from "node:fs/promises";
import path from "node:path";
import pLimit from "p-limit";

import { adaptScriptForStorytelling } from "./scriptReviewer.js";
import { generateStoryboard } from "./director.js";
import { generateSceneAudio, closeTtsClients } from "./tts.js";
import { generateImage } from "./generator.js";
import {
  createMotionClip,
  getAudioDuration,
  getMediaDuration,
  generateEpisodeSrt,
  findBgmFile,
  concatScenes,
  SCENE_PADDING_SECONDS,
} from "./editor.js";
import { runQualityComparison } from "./reviewer.js";

function resolveConcurrency(value, fallback = 3, max = 4) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

function padSceneId(sceneId) {
  return String(sceneId).padStart(3, "0");
}

export async function ensureEpisodeDirs(episodeDir) {
  const dirs = {
    root: episodeDir,
    audio: path.join(episodeDir, "audio"),
    images: path.join(episodeDir, "images"),
    merged: path.join(episodeDir, "merged"),
  };
  await Promise.all(
    Object.values(dirs).map((dir) => fs.mkdir(dir, { recursive: true }))
  );
  return dirs;
}

async function readStoryboardOrThrow(storyboardPath) {
  try {
    const raw = await fs.readFile(storyboardPath, "utf-8");
    const data = JSON.parse(raw);
    if (!Array.isArray(data) || data.length === 0) {
      throw new Error("storyboard.json rỗng.");
    }
    return data;
  } catch (err) {
    throw new Error(
      `Không tìm thấy hoặc không đọc được storyboard.json tại ${storyboardPath}. Hãy chạy "--stage prepare" trước. (${err.message})`
    );
  }
}

export async function runPrepareStage({
  scriptPath,
  episodeName,
  dirs,
  styleGuide,
  characters,
  autoAdaptStorytelling = false,
  onProgress = ({ message }) => console.log(message),
}) {
  onProgress({
    stage: "prepare",
    message: `\n=== GIAI ĐOẠN 1: PREPARE (${episodeName}) ===`,
  });

  let effectiveScriptPath = scriptPath;
  if (autoAdaptStorytelling) {
    const adaptedPath = path.join(dirs.root, `${episodeName}_storytelling.md`);
    effectiveScriptPath = await adaptScriptForStorytelling({
      scriptPath,
      adaptedScriptPath: adaptedPath,
      characters,
      onProgress,
    });
  }

  const storyboardPath = path.join(dirs.root, "storyboard.json");
  const scenes = await generateStoryboard({
    scriptPath: effectiveScriptPath,
    storyboardPath,
    styleGuide,
    characters,
  });

  const concurrency = resolveConcurrency(styleGuide.concurrency);
  // Tách limiter: giọng đọc (Edge TTS tự xếp hàng 1 luồng bên trong) không chiếm slot của việc sinh ảnh.
  const audioLimit = pLimit(concurrency);
  const imageLimit = pLimit(concurrency);
  onProgress({
    stage: "prepare",
    current: 0,
    total: scenes.length,
    message: `[Prepare] Bắt đầu tạo audio & ảnh song song (luồng tối đa: ${concurrency}) cho ${scenes.length} cảnh...`,
  });

  let completed = 0;
  const tasks = [];
  for (const scene of scenes) {
    const idStr = padSceneId(scene.scene_id);
    const audioPath = path.join(dirs.audio, `scene_${idStr}.mp3`);
    const imagePath = path.join(dirs.images, `scene_${idStr}.png`);

    tasks.push(
      audioLimit(() =>
        generateSceneAudio({
          scene,
          outputPath: audioPath,
          characters,
          styleGuide,
        })
      ),
      imageLimit(async () => {
        const res = await generateImage(scene.image_prompt, imagePath, {
          aspectRatio: styleGuide.aspect_ratio,
          sceneId: scene.scene_id,
          styleSuffix: styleGuide.prompt_suffix,
        });
        completed++;
        onProgress({
          stage: "prepare",
          current: completed,
          total: scenes.length,
          message: `[Prepare] Tiến độ cảnh: ${completed}/${scenes.length}`,
        });
        return res;
      })
    );
  }

  // Chờ TẤT CẢ task kết thúc rồi mới đóng client TTS và báo lỗi tổng hợp:
  // một task lỗi không được cắt ngang stream của các task còn lại.
  let results;
  try {
    results = await Promise.allSettled(tasks);
  } finally {
    closeTtsClients();
  }
  const failures = results.filter((r) => r.status === "rejected");
  if (failures.length > 0) {
    const detail = failures
      .slice(0, 3)
      .map((f) => String(f.reason?.message || f.reason))
      .join(" | ");
    throw new Error(
      `Prepare thất bại ${failures.length}/${results.length} tác vụ: ${detail}`
    );
  }

  return {
    storyboardPath,
    effectiveScriptPath,
    scenes,
  };
}

/** Xoá clip đã ghép của một cảnh để lần render sau dựng lại từ ảnh/audio mới. */
async function invalidateMergedClip(dirs, scene) {
  const mergedPath = path.join(
    dirs.merged,
    `scene_${padSceneId(scene.scene_id)}.mp4`
  );
  await fs.rm(mergedPath, { force: true });
}

export async function runRegenStage({
  dirs,
  styleGuide,
  characters,
  regenImageId,
  regenAudioId,
}) {
  const storyboardPath = path.join(dirs.root, "storyboard.json");
  const scenes = await readStoryboardOrThrow(storyboardPath);

  if (regenImageId !== undefined) {
    const sceneId = Number(regenImageId);
    const scene = scenes.find((s) => Number(s.scene_id) === sceneId);
    if (!scene) {
      throw new Error(`Không tìm thấy scene_id=${sceneId} trong storyboard.json.`);
    }
    const imagePath = path.join(
      dirs.images,
      `scene_${padSceneId(scene.scene_id)}.png`
    );
    await generateImage(scene.image_prompt, imagePath, {
      aspectRatio: styleGuide.aspect_ratio,
      sceneId: scene.scene_id,
      styleSuffix: styleGuide.prompt_suffix,
      force: true,
    });
    await invalidateMergedClip(dirs, scene);
  }

  if (regenAudioId !== undefined) {
    const sceneId = Number(regenAudioId);
    const scene = scenes.find((s) => Number(s.scene_id) === sceneId);
    if (!scene) {
      throw new Error(`Không tìm thấy scene_id=${sceneId} trong storyboard.json.`);
    }
    const audioPath = path.join(
      dirs.audio,
      `scene_${padSceneId(scene.scene_id)}.mp3`
    );
    try {
      await generateSceneAudio({
        scene,
        outputPath: audioPath,
        characters,
        styleGuide,
        force: true,
      });
      await invalidateMergedClip(dirs, scene);
    } finally {
      closeTtsClients();
    }
  }
}

export async function runRenderStage({
  episodeName,
  dirs,
  styleGuide,
  bgmDir,
  maxScenes,
  onProgress = ({ message }) => console.log(message),
}) {
  onProgress({
    stage: "render",
    message: `\n=== GIAI ĐOẠN 2: RENDER (${episodeName}) ===`,
  });

  const storyboardPath = path.join(dirs.root, "storyboard.json");
  let scenes = await readStoryboardOrThrow(storyboardPath);
  if (maxScenes && Number(maxScenes) > 0) {
    scenes = scenes.slice(0, Number(maxScenes));
    onProgress({
      stage: "render",
      message: `[Render] Giới hạn render ${scenes.length} cảnh đầu tiên (--max-scenes ${maxScenes}).`,
    });
  }

  for (const scene of scenes) {
    const idStr = padSceneId(scene.scene_id);
    const imagePath = path.join(dirs.images, `scene_${idStr}.png`);
    const audioPath = path.join(dirs.audio, `scene_${idStr}.mp3`);
    try {
      await fs.access(imagePath);
      await fs.access(audioPath);
    } catch {
      throw new Error(
        `Thiếu ảnh hoặc audio cho Scene ${scene.scene_id} (${imagePath} / ${audioPath}). Hãy chạy "--stage prepare" trước.`
      );
    }
  }

  const concurrency = resolveConcurrency(styleGuide.concurrency);
  const limit = pLimit(concurrency);

  onProgress({
    stage: "render",
    current: 0,
    total: scenes.length,
    message: `[Render] Đang tạo Ken Burns motion clip & ghép audio bằng FFmpeg (luồng tối đa: ${concurrency}) cho ${scenes.length} cảnh...`,
  });

  let renderedCount = 0;
  const mergedResults = await Promise.all(
    scenes.map((scene) =>
      limit(async () => {
        const idStr = padSceneId(scene.scene_id);
        const imagePath = path.join(dirs.images, `scene_${idStr}.png`);
        const audioPath = path.join(dirs.audio, `scene_${idStr}.mp3`);
        const mergedPath = path.join(dirs.merged, `scene_${idStr}.mp4`);

        const audioDuration = await getAudioDuration(audioPath);

        await createMotionClip(
          imagePath,
          audioPath,
          scene.camera_effect,
          mergedPath,
          {
            sceneId: scene.scene_id,
            aspectRatio: styleGuide.aspect_ratio,
          }
        );

        renderedCount++;
        onProgress({
          stage: "render",
          current: renderedCount,
          total: scenes.length,
          message: `[Render] Đã dựng clip ${renderedCount}/${scenes.length}`,
        });

        return {
          mergedPath,
          narration: scene.narration,
          audioDuration,
          // Dùng thời lượng THỰC của clip đã ghép để phụ đề không trôi dần qua hàng chục cảnh.
          totalDuration: await getMediaDuration(mergedPath).catch(
            () => audioDuration + SCENE_PADDING_SECONDS
          ),
        };
      })
    )
  );

  const mergedPaths = mergedResults.map((r) => r.mergedPath);
  const subtitleConfig = styleGuide.subtitle || {};
  let srtPath = null;

  if (subtitleConfig.enabled !== false) {
    srtPath = path.join(dirs.root, `${episodeName}.srt`);
    await generateEpisodeSrt(mergedResults, srtPath, subtitleConfig);
  }

  const bgmPath = await findBgmFile(bgmDir);
  const bgmVolume = Number(styleGuide.bgm_volume ?? 0.15);
  const finalOutputPath = path.join(dirs.root, `${episodeName}_final.mp4`);

  await concatScenes({
    mergedPaths,
    outputPath: finalOutputPath,
    bgmPath,
    bgmVolume,
    srtPath,
    subtitleConfig,
  });

  const comparison = await runQualityComparison({
    episodeName,
    dirs,
    scenes,
    styleGuide,
    bgmDir,
  });

  onProgress({
    stage: "completed",
    message: `\n=== HOÀN TẤT XUẤT BẢN: ${finalOutputPath} ===\n`,
  });

  return {
    finalVideo: finalOutputPath,
    cleanVideo: comparison.cleanCinemaPath,
    srtPath,
    comparisonReport: comparison.reportPath,
    storyboardPath,
  };
}

/**
 * Pure Engine entrypoint dùng chung cho cả CLI và Web Worker.
 * Hỗ trợ bật/tắt `humanReview`:
 * - `humanReview = false`: Chạy một mạch Input -> Output (không dừng hỏi lại).
 * - `humanReview = true`: Dừng sau `prepare` để người dùng duyệt/regen trước khi `render`.
 */
export async function runEpisodePipeline({
  scriptPath,
  episodeDir,
  episodeName,
  styleGuide,
  characters,
  bgmDir,
  stage = "auto",
  regenImageId,
  regenAudioId,
  maxScenes,
  humanReview,
  autoAdaptStorytelling,
  onProgress = ({ message }) => {
    if (message) console.log(message);
  },
}) {
  const dirs = await ensureEpisodeDirs(episodeDir);
  const isHumanReview =
    humanReview !== undefined
      ? Boolean(humanReview)
      : Boolean(styleGuide.human_review ?? false);
  const shouldAutoAdapt =
    autoAdaptStorytelling !== undefined
      ? Boolean(autoAdaptStorytelling)
      : Boolean(styleGuide.auto_adapt_storytelling ?? false);

  if (regenImageId !== undefined || regenAudioId !== undefined) {
    await runRegenStage({
      dirs,
      styleGuide,
      characters,
      regenImageId,
      regenAudioId,
    });
    return { status: "regenerated", dirs };
  }

  const normalizedStage = String(stage || "auto").toLowerCase();

  if (normalizedStage === "prepare") {
    const prep = await runPrepareStage({
      scriptPath,
      episodeName,
      dirs,
      styleGuide,
      characters,
      autoAdaptStorytelling: shouldAutoAdapt,
      onProgress,
    });
    return { status: "prepared", ...prep };
  }

  if (normalizedStage === "render") {
    const outputs = await runRenderStage({
      episodeName,
      dirs,
      styleGuide,
      bgmDir,
      maxScenes,
      onProgress,
    });
    return { status: "completed", outputs };
  }

  if (normalizedStage === "compare") {
    const storyboardPath = path.join(dirs.root, "storyboard.json");
    const scenes = await readStoryboardOrThrow(storyboardPath);
    const comparison = await runQualityComparison({
      episodeName,
      dirs,
      scenes,
      styleGuide,
      bgmDir,
    });
    return { status: "compared", outputs: comparison };
  }

  if (normalizedStage === "auto") {
    const prep = await runPrepareStage({
      scriptPath,
      episodeName,
      dirs,
      styleGuide,
      characters,
      autoAdaptStorytelling: shouldAutoAdapt,
      onProgress,
    });

    if (isHumanReview) {
      onProgress({
        stage: "awaiting_human_review",
        message: `[Pipeline] Đã bật human_review=true -> Tạm dừng sau prepare để duyệt ảnh/audio tại ${dirs.root}.`,
      });
      return {
        status: "awaiting_human_review",
        ...prep,
        dirs,
      };
    }

    const outputs = await runRenderStage({
      episodeName,
      dirs,
      styleGuide,
      bgmDir,
      maxScenes,
      onProgress,
    });
    return { status: "completed", outputs };
  }

  throw new Error(
    `Stage không hợp lệ: "${stage}". Hỗ trợ: auto | prepare | render | compare.`
  );
}
