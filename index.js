import "dotenv/config";
import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { Command } from "commander";
import { runEpisodePipeline } from "./src/pipeline.js";

const __dirname = path.dirname(fileURLToPath(import.meta.url));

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

async function main() {
  const program = new Command();

  program
    .name("ai-video-series")
    .description(
      "CLI tự động hóa quy trình sản xuất series video bằng AI (Chạy một mạch auto hoặc duyệt từng bước)"
    )
    .requiredOption("-s, --script <path>", "Đường dẫn đến file kịch bản (.txt | .md)")
    .option(
      "--stage <stage>",
      "Giai đoạn thực thi: auto | prepare | render | compare",
      "auto"
    )
    .option("--style <path>", "Đường dẫn file style JSON riêng (tùy chọn)")
    .option("--characters <path>", "Đường dẫn file characters JSON riêng (tùy chọn)")
    .option(
      "--human-review",
      "Bật chế độ tạm dừng sau prepare để người dùng duyệt ảnh/audio"
    )
    .option(
      "--no-human-review",
      "Tắt bước dừng duyệt thủ công — chạy một mạch Input -> Output (mặc định cho Web)"
    )
    .option(
      "--auto-adapt",
      "Tự động chuyển thể kịch bản thô sang dạng Truyện kể trước khi phân cảnh"
    )
    .option(
      "--no-auto-adapt",
      "Bỏ qua bước tự động chuyển thể truyện kể"
    )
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
    human_review: false,
    auto_adapt_storytelling: true,
  });

  const characters = await loadJsonConfig(charactersPath, {});
  const bgmDir = path.join(__dirname, "assets", "bgm");

  // Chỉ override cấu hình JSON nếu user truyền cờ CLI tường minh
  const hasHumanReviewFlag = process.argv.some((a) =>
    a === "--human-review" || a === "--no-human-review"
  );
  const hasAutoAdaptFlag = process.argv.some((a) =>
    a === "--auto-adapt" || a === "--no-auto-adapt"
  );

  const result = await runEpisodePipeline({
    scriptPath,
    episodeDir,
    episodeName,
    styleGuide,
    characters,
    bgmDir,
    stage: opts.stage,
    regenImageId: opts.regenImage,
    regenAudioId: opts.regenAudio,
    maxScenes: opts.maxScenes,
    humanReview: hasHumanReviewFlag ? opts.humanReview : undefined,
    autoAdaptStorytelling: hasAutoAdaptFlag ? opts.autoAdapt : undefined,
  });

  if (result.status === "awaiting_human_review") {
    console.log(`\nHãy kiểm tra ảnh/audio tại ${episodeDir}, sau đó chạy tiếp:`);
    console.log(
      `  node index.js --script ${path.relative(__dirname, scriptPath)} --stage render\n`
    );
  }
}

main().catch((err) => {
  console.error(`\n[ERROR] ${err.message}`);
  process.exit(1);
});
