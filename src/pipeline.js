import fs from "node:fs/promises";
import path from "node:path";
import pLimit from "p-limit";

import { adaptScriptForStorytelling } from "./scriptReviewer.js";
import { generateStoryboard, computeStoryboardInputsHash } from "./director.js";
import { generateSceneAudio, closeTtsClients, describeSceneVoice } from "./tts.js";
import { generateImage, buildFinalPrompt, resolveImageModel } from "./generator.js";
import { Manifest, hashOf, hashFile } from "./manifest.js";
import {
  createMotionClip,
  getAudioDuration,
  getMediaDuration,
  generateEpisodeSrt,
  findBgmFile,
  concatScenes,
  SCENE_PADDING_SECONDS,
  EDITOR_VERSION,
} from "./editor.js";
import { runQualityComparison } from "./reviewer.js";

function resolveConcurrency(value, fallback = 3, max = 4) {
  const n = Math.floor(Number(value));
  if (!Number.isFinite(n) || n < 1) return fallback;
  return Math.min(n, max);
}

/** Khoá của audio một cảnh: lời đọc + giọng + tốc độ + cao độ + provider. */
export function audioKeyFor({ scene, characters, styleGuide }) {
  const voice = describeSceneVoice({ scene, characters, styleGuide });
  return hashOf({
    narration: String(scene.narration || "").normalize("NFC").trim(),
    ...voice,
  });
}

/** Khoá của ảnh một cảnh: prompt cuối cùng + model + tỷ lệ khung hình. */
export function imageKeyFor({ scene, styleGuide }) {
  return hashOf({
    prompt: buildFinalPrompt(scene.image_prompt, styleGuide.prompt_suffix),
    model: resolveImageModel(),
    aspect: styleGuide.aspect_ratio || "9:16",
  });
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

  const manifest = await Manifest.load(dirs.root);
  const log = (message) => onProgress({ stage: "prepare", message });

  let effectiveScriptPath = scriptPath;
  if (autoAdaptStorytelling) {
    const adaptedPath = path.join(dirs.root, `${episodeName}_storytelling.md`);
    // Khoá theo kịch bản gốc: sửa kịch bản gốc thì bản chuyển thể được làm lại;
    // tự tay sửa bản chuyển thể thì được giữ nguyên.
    const rawScript = await fs.readFile(scriptPath, "utf-8");
    const adaptKey = hashOf({
      v: 1,
      raw: rawScript.normalize("NFC"),
      characters: Object.keys(characters || {}),
    });
    await manifest.reconcile("storytelling", adaptKey, adaptedPath, log);
    effectiveScriptPath = await adaptScriptForStorytelling({
      scriptPath,
      adaptedScriptPath: adaptedPath,
      characters,
      onProgress,
    });
    manifest.set("storytelling", adaptKey);
  }

  const storyboardPath = path.join(dirs.root, "storyboard.json");
  const storyboardKey = await computeStoryboardInputsHash({
    scriptPath: effectiveScriptPath,
    styleGuide,
    characters,
  });
  await manifest.reconcile("storyboard", storyboardKey, storyboardPath, log);
  const scenes = await generateStoryboard({
    scriptPath: effectiveScriptPath,
    storyboardPath,
    styleGuide,
    characters,
  });
  manifest.set("storyboard", storyboardKey);
  await manifest.save();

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

    const audioName = `audio/scene_${idStr}`;
    const imageName = `images/scene_${idStr}`;
    const audioKey = audioKeyFor({ scene, characters, styleGuide });
    const imageKey = imageKeyFor({ scene, styleGuide });

    tasks.push(
      audioLimit(async () => {
        await manifest.reconcile(audioName, audioKey, audioPath, log);
        const res = await generateSceneAudio({
          scene,
          outputPath: audioPath,
          characters,
          styleGuide,
        });
        manifest.set(audioName, audioKey);
        return res;
      }),
      imageLimit(async () => {
        await manifest.reconcile(imageName, imageKey, imagePath, log);
        const res = await generateImage(scene.image_prompt, imagePath, {
          aspectRatio: styleGuide.aspect_ratio,
          sceneId: scene.scene_id,
          styleSuffix: styleGuide.prompt_suffix,
        });
        manifest.set(imageName, imageKey);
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
    // Lưu khoá của những gì đã tạo xong, kể cả khi có tác vụ lỗi (lần sau không làm lại).
    await manifest.save().catch(() => {});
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
  const manifest = await Manifest.load(dirs.root);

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
    manifest.set(
      `images/scene_${padSceneId(scene.scene_id)}`,
      imageKeyFor({ scene, styleGuide })
    );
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
      manifest.set(
        `audio/scene_${padSceneId(scene.scene_id)}`,
        audioKeyFor({ scene, characters, styleGuide })
      );
      await invalidateMergedClip(dirs, scene);
    } finally {
      closeTtsClients();
    }
  }
  await manifest.save();
}

export async function runRenderStage({
  episodeName,
  dirs,
  styleGuide,
  characters = {},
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

  // Asset phải còn khớp với storyboard hiện tại. Nếu storyboard/giọng/style đã đổi mà chưa chạy
  // lại prepare thì video sẽ dùng tiếng/ảnh cũ với phụ đề mới -> dừng và báo rõ.
  const manifest = await Manifest.load(dirs.root);
  const stale = [];
  for (const scene of scenes) {
    const idStr = padSceneId(scene.scene_id);
    const checks = [
      [`audio/scene_${idStr}`, audioKeyFor({ scene, characters, styleGuide }), "giọng đọc"],
      [`images/scene_${idStr}`, imageKeyFor({ scene, styleGuide }), "ảnh"],
    ];
    for (const [name, key, label] of checks) {
      const recorded = manifest.get(name);
      if (recorded && recorded !== key) stale.push(`Scene ${scene.scene_id} (${label})`);
    }
  }
  if (stale.length > 0) {
    throw new Error(
      `Asset đã cũ so với storyboard/cấu hình hiện tại: ${stale.slice(0, 6).join(", ")}${
        stale.length > 6 ? ` và ${stale.length - 6} mục khác` : ""
      }. Hãy chạy lại "--stage prepare" (chỉ các mục đã đổi được tạo lại).`
    );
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

        // Khoá clip = nội dung thực của ảnh + audio + hiệu ứng + tỷ lệ + phiên bản editor.
        const clipName = `merged/scene_${idStr}`;
        const clipKey = hashOf({
          image: await hashFile(imagePath),
          audio: await hashFile(audioPath),
          effect: scene.camera_effect || "zoom_in",
          aspect: styleGuide.aspect_ratio || "9:16",
          editor: EDITOR_VERSION,
        });
        await manifest.reconcile(clipName, clipKey, mergedPath, (message) =>
          onProgress({ stage: "render", message })
        );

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
        manifest.set(clipName, clipKey);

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

  await manifest.save();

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
      characters,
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
      characters,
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
