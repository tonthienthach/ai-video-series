import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import pLimit from "p-limit";

import { generateStoryboard } from "./src/director.js";
import { generateSceneAudio } from "./src/tts.js";
import { generateImage } from "./src/generator.js";
import {
  createMotionClip,
  getAudioDuration,
  generateEpisodeSrt,
  findBgmFile,
  concatScenes,
  SCENE_PADDING_SECONDS,
} from "./src/editor.js";
import { runQualityComparison } from "./src/reviewer.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

function padSceneId(sceneId) {
  return String(sceneId).padStart(3, "0");
}

async function loadJsonConfig(filePath, fallback = {}) {
  try {
    const raw = await fs.readFile(filePath, "utf-8");
    return JSON.parse(raw);
  } catch (err) {
    console.warn(
      `[Config] Không thể đọc ${path.relative(__dirname, filePath)}: ${err.message}. Dùng mặc định.`
    );
    return fallback;
  }
}

async function ensureEpisodeDirs(episodeDir) {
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

async function runPrepare({
  scriptPath,
  episodeName,
  dirs,
  styleGuide,
  characters,
}) {
  console.log(`\n=== GIAI ĐOẠN 1: PREPARE (${episodeName}) ===`);
  const storyboardPath = path.join(dirs.root, "storyboard.json");

  const scenes = await generateStoryboard({
    scriptPath,
    storyboardPath,
    styleGuide,
    characters,
  });

  const concurrency = Number(styleGuide.concurrency || 3);
  const limit = pLimit(concurrency);
  console.log(
    `[Prepare] Bắt đầu tạo audio & ảnh song song (luồng tối đa: ${concurrency}) cho ${scenes.length} cảnh...`
  );

  const tasks = [];
  for (const scene of scenes) {
    const idStr = padSceneId(scene.scene_id);
    const audioPath = path.join(dirs.audio, `scene_${idStr}.mp3`);
    const imagePath = path.join(dirs.images, `scene_${idStr}.png`);

    tasks.push(
      limit(() =>
        generateSceneAudio({
          scene,
          outputPath: audioPath,
          characters,
          styleGuide,
        })
      ),
      limit(() =>
        generateImage(scene.image_prompt, imagePath, {
          aspectRatio: styleGuide.aspect_ratio,
          sceneId: scene.scene_id,
          styleSuffix: styleGuide.prompt_suffix,
        })
      )
    );
  }

  await Promise.all(tasks);

  console.log(`\n[Prepare] Hoàn tất! Hãy kiểm tra và duyệt ảnh/audio tại:`);
  console.log(`  - Storyboard : ${storyboardPath}`);
  console.log(`  - Ảnh tĩnh   : ${dirs.images}`);
  console.log(`  - Giọng đọc  : ${dirs.audio}`);
  console.log(
    `Nếu cần tạo lại cảnh nào, dùng --regen-image <id> hoặc --regen-audio <id>.`
  );
  console.log(
    `Khi đã hài lòng, chạy tiếp: node index.js --script ${path.relative(__dirname, scriptPath)} --stage render\n`
  );
}

async function runRegen({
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
    await generateSceneAudio({
      scene,
      outputPath: audioPath,
      characters,
      styleGuide,
      force: true,
    });
  }
}

async function runRender({ episodeName, dirs, styleGuide, maxScenes }) {
  console.log(`\n=== GIAI ĐOẠN 2: RENDER (${episodeName}) ===`);
  const storyboardPath = path.join(dirs.root, "storyboard.json");
  let scenes = await readStoryboardOrThrow(storyboardPath);
  if (maxScenes && Number(maxScenes) > 0) {
    scenes = scenes.slice(0, Number(maxScenes));
    console.log(`[Render] Giới hạn render ${scenes.length} cảnh đầu tiên (--max-scenes ${maxScenes}).`);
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

  const concurrency = Number(styleGuide.concurrency || 3);
  const limit = pLimit(concurrency);

  console.log(
    `[Render] Đang tạo Ken Burns motion clip & ghép audio bằng FFmpeg (luồng tối đa: ${concurrency}) cho ${scenes.length} cảnh...`
  );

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

        return {
          mergedPath,
          narration: scene.narration,
          audioDuration,
          totalDuration: audioDuration + SCENE_PADDING_SECONDS,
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

  const bgmDir = path.join(__dirname, "assets", "bgm");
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

  await runQualityComparison({
    episodeName,
    dirs,
    scenes,
    styleGuide,
    bgmDir,
  });

  console.log(`\n=== HOÀN TẤT XUẤT BẢN: ${finalOutputPath} ===\n`);
}

async function runCompare({ episodeName, dirs, styleGuide }) {
  console.log(`\n=== SO SÁNH & ĐÁNH GIÁ CHẤT LƯỢNG (${episodeName}) ===`);
  const storyboardPath = path.join(dirs.root, "storyboard.json");
  const scenes = await readStoryboardOrThrow(storyboardPath);
  const bgmDir = path.join(__dirname, "assets", "bgm");

  await runQualityComparison({
    episodeName,
    dirs,
    scenes,
    styleGuide,
    bgmDir,
  });
}

async function main() {
  const program = new Command();

  program
    .name("ai-video-series")
    .description(
      "CLI tự động hóa quy trình sản xuất series video bằng AI miễn phí 100% (Pollinations + FFmpeg Ken Burns + Edge/Vbee TTS)"
    )
    .requiredOption("-s, --script <path>", "Đường dẫn đến file kịch bản (.txt | .md)")
    .option("--stage <stage>", "Giai đoạn thực thi: prepare | render | compare")
    .option("--style <path>", "Đường dẫn file style JSON riêng (tùy chọn)")
    .option("--characters <path>", "Đường dẫn file characters JSON riêng (tùy chọn)")
    .option(
      "--regen-image <sceneId>",
      "Tạo lại ảnh tĩnh cho scene_id chỉ định"
    )
    .option(
      "--regen-audio <sceneId>",
      "Tạo lại giọng đọc cho scene_id chỉ định"
    )
    .option(
      "--max-scenes <count>",
      "Giới hạn số cảnh đầu tiên khi render (dùng để xuất bản xem trước)"
    );

  program.parse(process.argv);
  const opts = program.opts();

  const scriptPath = path.resolve(process.cwd(), opts.script);
  try {
    await fs.access(scriptPath);
  } catch {
    throw new Error(`Không tìm thấy file kịch bản: ${scriptPath}`);
  }

  const episodeName = path.basename(scriptPath, path.extname(scriptPath));
  const parentDirName = path.basename(path.dirname(scriptPath));
  const rootScriptDirs = new Set(["scripts", "kich_ban", path.basename(__dirname)]);
  const seriesName = rootScriptDirs.has(parentDirName) ? null : parentDirName;

  const episodeDir = seriesName
    ? path.join(__dirname, "output", seriesName, episodeName)
    : path.join(__dirname, "output", episodeName);
  const dirs = await ensureEpisodeDirs(episodeDir);

  async function resolveConfigPath(
    explicitOpt,
    perEpisodePath,
    perSeriesPath,
    defaultPath
  ) {
    if (explicitOpt) {
      return path.resolve(process.cwd(), explicitOpt);
    }
    for (const candidate of [perEpisodePath, perSeriesPath].filter(Boolean)) {
      try {
        await fs.access(candidate);
        return candidate;
      } catch {
        // Thử đường dẫn tiếp theo
      }
    }
    return defaultPath;
  }

  const stylePath = await resolveConfigPath(
    opts.style,
    path.join(__dirname, "config", "styles", `${episodeName}.json`),
    seriesName
      ? path.join(__dirname, "config", "styles", `${seriesName}.json`)
      : null,
    path.join(__dirname, "config", "style_guide.json")
  );
  const charactersPath = await resolveConfigPath(
    opts.characters,
    path.join(__dirname, "config", "characters", `${episodeName}.json`),
    seriesName
      ? path.join(__dirname, "config", "characters", `${seriesName}.json`)
      : null,
    path.join(__dirname, "config", "characters.json")
  );

  if (seriesName) {
    console.log(`[Config] Series    : ${seriesName}`);
  }
  console.log(`[Config] Style     : ${path.relative(__dirname, stylePath)}`);
  console.log(`[Config] Characters: ${path.relative(__dirname, charactersPath)}`);

  const styleGuide = await loadJsonConfig(stylePath, {
    visual_style: "cinematic illustration, warm lighting, 4k",
    aspect_ratio: "9:16",
    bgm_volume: 0.15,
    tts_provider: "edge",
    concurrency: 3,
  });

  const characters = await loadJsonConfig(charactersPath, {});

  if (opts.regenImage !== undefined || opts.regenAudio !== undefined) {
    await runRegen({
      dirs,
      styleGuide,
      characters,
      regenImageId: opts.regenImage,
      regenAudioId: opts.regenAudio,
    });
    return;
  }

  const stage = opts.stage?.toLowerCase();
  if (stage === "prepare") {
    await runPrepare({
      scriptPath,
      episodeName,
      dirs,
      styleGuide,
      characters,
    });
  } else if (stage === "render") {
    await runRender({
      episodeName,
      dirs,
      styleGuide,
      maxScenes: opts.maxScenes,
    });
  } else if (stage === "compare") {
    await runCompare({
      episodeName,
      dirs,
      styleGuide,
    });
  } else {
    throw new Error(
      'Vui lòng chỉ định "--stage prepare", "--stage render", "--stage compare", hoặc "--regen-image / --regen-audio".'
    );
  }
}

main().catch((err) => {
  console.error(`\n[ERROR] ${err.message}`);
  process.exit(1);
});
