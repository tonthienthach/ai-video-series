import fs from "node:fs/promises";
import path from "node:path";
import crypto from "node:crypto";

const DATA_DIR = path.resolve(import.meta.dirname, "../data");
const STORE_PATH = path.join(DATA_DIR, "store.json");

const DEFAULT_STORE = {
  schema_version: 1,
  scripts: [],
  jobs: [],
};

async function ensureStore() {
  await fs.mkdir(DATA_DIR, { recursive: true });
  try {
    const raw = await fs.readFile(STORE_PATH, "utf-8");
    return JSON.parse(raw);
  } catch {
    await fs.writeFile(STORE_PATH, JSON.stringify(DEFAULT_STORE, null, 2), "utf-8");
    return structuredClone(DEFAULT_STORE);
  }
}

async function saveStore(store) {
  await fs.mkdir(DATA_DIR, { recursive: true });
  await fs.writeFile(STORE_PATH, JSON.stringify(store, null, 2), "utf-8");
}

export async function listScripts() {
  const store = await ensureStore();
  return store.scripts;
}

export async function saveScriptVersion({ id, seriesName, title, content, score = null }) {
  const store = await ensureStore();
  const now = new Date().toISOString();

  let script = id ? store.scripts.find((s) => s.id === id) : null;
  if (!script) {
    script = {
      id: crypto.randomUUID(),
      seriesName: seriesName || "custom-series",
      title: title || "Tập mới",
      versions: [],
      createdAt: now,
      updatedAt: now,
    };
    store.scripts.unshift(script);
  } else {
    script.seriesName = seriesName || script.seriesName;
    script.title = title || script.title;
    script.updatedAt = now;
  }

  const versionNumber = script.versions.length + 1;
  const version = {
    versionId: crypto.randomUUID(),
    versionNumber,
    content,
    score,
    createdAt: now,
  };
  script.versions.unshift(version);
  script.latestVersionId = version.versionId;

  await saveStore(store);
  return { script, version };
}

export async function updateScriptScore(scriptId, versionId, score) {
  const store = await ensureStore();
  const script = store.scripts.find((s) => s.id === scriptId);
  if (!script) return null;
  const ver = script.versions.find((v) => v.versionId === versionId);
  if (ver) {
    ver.score = score;
    await saveStore(store);
  }
  return script;
}

export async function listJobs() {
  const store = await ensureStore();
  return store.jobs;
}

export async function getJob(jobId) {
  const store = await ensureStore();
  return store.jobs.find((j) => j.id === jobId) || null;
}

export async function upsertJob(jobData) {
  const store = await ensureStore();
  const idx = store.jobs.findIndex((j) => j.id === jobData.id);
  const now = new Date().toISOString();
  if (idx === -1) {
    const record = { ...jobData, createdAt: now, updatedAt: now };
    store.jobs.unshift(record);
    await saveStore(store);
    return record;
  }
  store.jobs[idx] = { ...store.jobs[idx], ...jobData, updatedAt: now };
  await saveStore(store);
  return store.jobs[idx];
}

/**
 * Đọc các preset Style & Characters từ thư mục config/ của repo (chỉ đọc, không sửa).
 */
export async function listPresets(repoRoot) {
  const presets = [];

  async function readJsonSafe(p, fallback = {}) {
    try {
      return JSON.parse(await fs.readFile(p, "utf-8"));
    } catch {
      return fallback;
    }
  }

  // Preset mặc định
  presets.push({
    id: "default",
    name: "Mặc định (Anime 9:16)",
    styleGuide: await readJsonSafe(path.join(repoRoot, "config", "style_guide.json")),
    characters: await readJsonSafe(path.join(repoRoot, "config", "characters.json")),
  });

  // Các preset theo series trong config/styles/
  const stylesDir = path.join(repoRoot, "config", "styles");
  try {
    const files = await fs.readdir(stylesDir);
    for (const file of files) {
      if (!file.endsWith(".json")) continue;
      const id = path.basename(file, ".json");
      const styleGuide = await readJsonSafe(path.join(stylesDir, file));
      const characters = await readJsonSafe(
        path.join(repoRoot, "config", "characters", file)
      );
      presets.push({
        id,
        name: styleGuide.series_name || id,
        styleGuide,
        characters,
      });
    }
  } catch {
    // Bỏ qua nếu chưa có thư mục config/styles
  }

  return presets;
}
