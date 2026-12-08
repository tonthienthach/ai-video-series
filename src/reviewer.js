import fs from "node:fs/promises";
import path from "node:path";
import ffmpeg from "fluent-ffmpeg";
import ffprobeStatic from "ffprobe-static";
import { concatScenes, findBgmFile } from "./editor.js";

ffmpeg.setFfprobePath(ffprobeStatic.path);

function probeVideo(filePath) {
  return new Promise((resolve, reject) => {
    ffmpeg.ffprobe(filePath, (err, metadata) => {
      if (err) return reject(err);
      resolve(metadata);
    });
  });
}

async function getVideoMetrics(filePath) {
  try {
    const stat = await fs.stat(filePath);
    const meta = await probeVideo(filePath);
    const vStream = (meta.streams || []).find((s) => s.codec_type === "video");
    const aStream = (meta.streams || []).find((s) => s.codec_type === "audio");
    const duration = Number(meta?.format?.duration || 0);
    const sizeMb = stat.size / (1024 * 1024);

    return {
      exists: true,
      fileName: path.basename(filePath),
      durationSec: duration,
      durationFormatted: `${Math.floor(duration / 60)}m ${Math.round(duration % 60)}s`,
      resolution: vStream ? `${vStream.width}x${vStream.height}` : "N/A",
      fps: vStream?.r_frame_rate || "N/A",
      videoCodec: vStream?.codec_name || "N/A",
      audioCodec: aStream?.codec_name || "N/A",
      bitrateKbps: meta?.format?.bit_rate
        ? Math.round(Number(meta.format.bit_rate) / 1000)
        : 0,
      sizeMb: Number(sizeMb.toFixed(2)),
    };
  } catch {
    return { exists: false, fileName: path.basename(filePath) };
  }
}

/**
 * Tạo bản đối chiếu thứ 2 (Clean Cinema không hardsub) và xuất báo cáo so sánh 2 dạng video
 * để đánh giá chất lượng phù hợp nhất với thể loại hiện tại.
 */
export async function runQualityComparison({
  episodeName,
  dirs,
  scenes,
  styleGuide,
  bgmDir,
}) {
  const finalHardsubPath = path.join(dirs.root, `${episodeName}_final.mp4`);
  const cleanCinemaPath = path.join(dirs.root, `${episodeName}_clean.mp4`);
  const srtPath = path.join(dirs.root, `${episodeName}.srt`);
  const reportPath = path.join(dirs.root, `${episodeName}_comparison_report.md`);

  // Kiểm tra đã có bản final chưa
  try {
    await fs.access(finalHardsubPath);
  } catch {
    throw new Error(
      `Chưa tìm thấy ${path.basename(finalHardsubPath)}. Hãy chạy "--stage render" trước khi so sánh.`
    );
  }

  // Tạo thêm bản Clean Cinema (không hardsub) nếu chưa có để so sánh 2 dạng
  let cleanExists = false;
  try {
    // Chỉ coi bản clean là còn dùng được nếu mới hơn bản final (không phải của lần render cũ).
    const [cleanStat, finalStat] = await Promise.all([
      fs.stat(cleanCinemaPath),
      fs.stat(finalHardsubPath),
    ]);
    cleanExists = cleanStat.size > 0 && cleanStat.mtimeMs >= finalStat.mtimeMs;
  } catch {
    cleanExists = false;
  }

  if (!cleanExists) {
    const mergedPaths = scenes.map((s) =>
      path.join(dirs.merged, `scene_${String(s.scene_id).padStart(3, "0")}.mp4`)
    );
    const bgmPath = await findBgmFile(bgmDir);
    const bgmVolume = Number(styleGuide.bgm_volume ?? 0.15);

    console.log(
      `[Compare] Đang xuất thêm bản đối chiếu 2 (Clean Cinema không phụ đề): ${path.basename(cleanCinemaPath)}...`
    );
    await concatScenes({
      mergedPaths,
      outputPath: cleanCinemaPath,
      bgmPath,
      bgmVolume,
      srtPath: null,
      subtitleConfig: { enabled: false },
    });
  } else {
    console.log(
      `[Compare] Đã có sẵn bản Clean Cinema: ${path.basename(cleanCinemaPath)} -> Bỏ qua render lại.`
    );
  }

  const metricsA = await getVideoMetrics(finalHardsubPath);
  const metricsB = await getVideoMetrics(cleanCinemaPath);

  // Thống kê phân bổ nhân vật & hiệu ứng camera trong storyboard
  const charCounts = {};
  const effectCounts = {};
  for (const s of scenes) {
    const c = s.character_ref || "Narrator";
    const e = s.camera_effect || "zoom_in";
    charCounts[c] = (charCounts[c] || 0) + 1;
    effectCounts[e] = (effectCounts[e] || 0) + 1;
  }

  const hasSrt = await fs
    .access(srtPath)
    .then(() => true)
    .catch(() => false);

  const report = `# Báo Cáo So Sánh & Đánh Giá Chất Lượng — ${episodeName}

- **Series / Thể loại:** ${styleGuide.series_name || "Default"} (\`${styleGuide.aspect_ratio || "16:9"}\`)
- **Tổng số shots:** ${scenes.length} shots
- **Phân bổ nhân vật:** ${Object.entries(charCounts)
    .map(([k, v]) => `${k} (${v})`)
    .join(", ")}
- **Phân bổ chuyển động Ken Burns:** ${Object.entries(effectCounts)
    .map(([k, v]) => `${k} (${v})`)
    .join(", ")}

---

## 1. So sánh thông số 2 dạng video đầu ra

| Tiêu chí | Dạng 1: Hardsub (\`${metricsA.fileName}\`) | Dạng 2: Clean Cinema (\`${metricsB.fileName}\`) |
|---|---|---|
| **Thời lượng** | ${metricsA.durationFormatted} (${metricsA.durationSec.toFixed(1)}s) | ${metricsB.durationFormatted} (${metricsB.durationSec.toFixed(1)}s) |
| **Độ phân giải / FPS** | ${metricsA.resolution} @ ${metricsA.fps} fps | ${metricsB.resolution} @ ${metricsB.fps} fps |
| **Codec (Video / Audio)** | ${metricsA.videoCodec} / ${metricsA.audioCodec} | ${metricsB.videoCodec} / ${metricsB.audioCodec} |
| **Bitrate / Dung lượng** | ${metricsA.bitrateKbps} kbps / ${metricsA.sizeMb} MB | ${metricsB.bitrateKbps} kbps / ${metricsB.sizeMb} MB |
| **Phụ đề** | Burn cứng (Hardsub) vào khung hình | Không burn chữ (dùng kèm \`${hasSrt ? path.basename(srtPath) : "N/A"}\` Softsub nếu cần) |

---

## 2. Đánh giá mức độ phù hợp với thể loại 3D Sci-Fi Space Opera

- **Dạng 1 (Hardsub — \`${metricsA.fileName}\`):**
  - *Ưu điểm:* Người xem đọc được ngay lời thoại quân sự/thuật ngữ khoa học viễn tưởng (*Outpost-17, Aegis-01, Vực Thẳm*) trên mọi thiết bị kể cả khi tắt tiếng.
  - *Nhược điểm:* Re-encode lại video khi burn chữ; chữ che một phần đáy khung hình 16:9.
- **Dạng 2 (Clean Cinema — \`${metricsB.fileName}\`):**
  - *Ưu điểm:* Giữ nguyên 100% khung hình điện ảnh sạch sẽ, không che chi tiết tàu chiến/ánh sáng volumetric; ghép nối \`-c copy\` giữ chất lượng gốc từ các shot. Khi đăng YouTube có thể upload file \`.srt\` rời để người xem tự bật/tắt phụ đề (hỗ trợ đa ngôn ngữ sau này).
  - *Nhược điểm:* Không có chữ trực tiếp nếu chia sẻ lên nền tảng không hỗ trợ softsub.

## 3. Checklist kiểm tra chất lượng trước khi chốt bản cuối
1. [ ] **Đồng nhất tạo hình 6 nhân vật:** Mở ngẫu nhiên 3–5 ảnh trong \`images/\` kiểm tra Aria Voss (sẹo lông mày trái, tóc nâu ngắn), Kael Ren (nốt ruồi má phải), Marcus Hale (tóc/râu bạc), The Observer (giáp đen + mắt tím), Elias Ward, Noah Chen (kính AR).
2. [ ] **Không khí 3D Sci-Fi:** Ảnh đúng tông xanh navy / xám thép / đỏ thẫm, không bị lệch sang anime/2D.
3. [ ] **Âm thanh & Nhịp đọc:** Nghe thử các cảnh hội thoại liên tiếp xem tốc độ/cao độ phân biệt được các nhân vật hay cần regen câu nào bằng \`--regen-audio <id>\`.
4. [ ] **Chốt bản phát hành:** Chọn \`${metricsA.fileName}\` (nếu ưu tiên xem nhanh có sẵn chữ) hoặc \`${metricsB.fileName}\` + \`${episodeName}.srt\` (nếu ưu tiên chất lượng điện ảnh tối đa trên YouTube).
`;

  await fs.writeFile(reportPath, report, "utf-8");
  console.log(`[Compare] Đã xuất báo cáo so sánh 2 dạng tại: ${reportPath}`);
  return { reportPath, finalHardsubPath, cleanCinemaPath };
}
