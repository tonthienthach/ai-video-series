"use client";

import React, { useEffect, useRef, useState } from "react";

interface Preset {
  id: string;
  name: string;
  styleGuide: Record<string, any>;
  characters: Record<string, any>;
}

interface Evaluation {
  total_score: number;
  verdict: "READY_FOR_PREPARE" | "NEEDS_ADAPTATION";
  breakdown: {
    pacing: number;
    narrative_flow: number;
    visual_stillness: number;
    character_consistency: number;
    tts_readability: number;
  };
  estimated_shots: number;
  estimated_duration_minutes: number;
  warnings: string[];
  suggestions: string[];
}

interface Job {
  id: string;
  seriesName: string;
  episodeName: string;
  status: string;
  stage: string;
  progress: number;
  logs: string[];
  error?: string;
  updatedAt: string;
  outputs?: {
    finalVideoUrl?: string | null;
    cleanVideoUrl?: string | null;
    srtUrl?: string | null;
    comparisonReportUrl?: string | null;
    storyboard?: Array<Record<string, any>> | null;
    mediaBaseUrl?: string;
  } | null;
}

function getAccessToken(): string {
  if (typeof window === "undefined") return "";
  return localStorage.getItem("access_token") || "";
}

/** fetch kèm access token (nếu backend bật API_ACCESS_TOKEN). */
function apiFetch(input: string, init: RequestInit = {}) {
  const token = getAccessToken();
  const headers = new Headers(init.headers);
  if (token) headers.set("x-access-token", token);
  return fetch(input, { ...init, headers });
}

export default function StudioPage() {
  const [presets, setPresets] = useState<Preset[]>([]);
  const [selectedPresetId, setSelectedPresetId] = useState("vu-tru-tro-tan");
  const [scripts, setScripts] = useState<any[]>([]);
  const [jobs, setJobs] = useState<Job[]>([]);

  const [activeTab, setActiveTab] = useState<"editor" | "review" | "compare">("editor");
  const [seriesName, setSeriesName] = useState("vu-tru-tro-tan");
  const [episodeName, setEpisodeName] = useState("tap_01");
  const [aspectRatio, setAspectRatio] = useState("16:9");
  const [ttsProvider, setTtsProvider] = useState("edge");
  const [humanReview, setHumanReview] = useState(false);
  const [autoAdapt, setAutoAdapt] = useState(true);
  const [subtitleEnabled, setSubtitleEnabled] = useState(true);
  const [scriptContent, setScriptContent] = useState("");
  const [currentScriptId, setCurrentScriptId] = useState<string | undefined>();
  const [bgmFile, setBgmFile] = useState<File | null>(null);

  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [activeJob, setActiveJob] = useState<Job | null>(null);

  const [keysModalOpen, setKeysModalOpen] = useState(false);
  const [keyGemini, setKeyGemini] = useState("");
  const [keyCfAccount, setKeyCfAccount] = useState("");
  const [keyCfToken, setKeyCfToken] = useState("");
  const [keyAccess, setKeyAccess] = useState("");

  const eventSourceRef = useRef<EventSource | null>(null);

  const currentPreset = presets.find((p) => p.id === selectedPresetId) || presets[0];

  function getApiKeys() {
    if (typeof window === "undefined") return {};
    return {
      geminiApiKey: localStorage.getItem("byok_gemini") || "",
      cfAccountId: localStorage.getItem("byok_cf_account") || "",
      cfApiToken: localStorage.getItem("byok_cf_token") || "",
      ttsProvider,
    };
  }

  function buildStyleGuide() {
    const base = structuredClone(currentPreset?.styleGuide || {});
    base.aspect_ratio = aspectRatio;
    base.tts_provider = ttsProvider;
    base.human_review = humanReview;
    base.auto_adapt_storytelling = autoAdapt;
    base.subtitle = { ...(base.subtitle || {}), enabled: subtitleEnabled };
    return base;
  }

  async function refreshAll() {
    const [pRes, sRes, jRes] = await Promise.all([
      apiFetch("/api/v1/presets"),
      apiFetch("/api/v1/scripts"),
      apiFetch("/api/v1/jobs"),
    ]);
    const pData = await pRes.json();
    const sData = await sRes.json();
    const jData = await jRes.json();

    const loadedPresets: Preset[] = pData.presets || [];
    setPresets(loadedPresets);
    if (loadedPresets.length > 0 && presets.length === 0) {
      const pref = loadedPresets.find((x) => x.id === "vu-tru-tro-tan") || loadedPresets[0];
      applyPreset(pref);
    }
    setScripts(sData.scripts || []);
    setJobs(jData.jobs || []);
  }

  function applyPreset(preset: Preset) {
    setSelectedPresetId(preset.id);
    setSeriesName(preset.id === "default" ? "custom-series" : preset.id);
    setAspectRatio(preset.styleGuide?.aspect_ratio || "16:9");
    setTtsProvider(preset.styleGuide?.tts_provider || "edge");
    setHumanReview(Boolean(preset.styleGuide?.human_review));
    setAutoAdapt(preset.styleGuide?.auto_adapt_storytelling !== false);
    setSubtitleEnabled(preset.styleGuide?.subtitle?.enabled !== false);
  }

  useEffect(() => {
    refreshAll().catch(() => {});
    return () => eventSourceRef.current?.close();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function subscribeJob(job: Job) {
    setActiveJob(job);
    eventSourceRef.current?.close();
    const token = getAccessToken();
    const es = new EventSource(
      `/api/v1/jobs/${job.id}/events${
        token ? `?access_token=${encodeURIComponent(token)}` : ""
      }`
    );
    eventSourceRef.current = es;

    es.onmessage = (ev) => {
      let msg: any;
      try {
        msg = JSON.parse(ev.data);
      } catch {
        return;
      }
      if (msg.type === "snapshot") {
        if (msg.job) setActiveJob(msg.job);
      } else if (msg.type === "progress") {
        setActiveJob((prev) =>
          prev
            ? {
                ...prev,
                stage: msg.stage || prev.stage,
                progress: msg.progress ?? prev.progress,
                logs: msg.logs || prev.logs,
              }
            : prev
        );
      } else if (msg.type === "done") {
        es.close();
        setActiveJob(msg.job);
        refreshAll();
        if (msg.job?.outputs?.finalVideoUrl) setActiveTab("compare");
        else if (msg.job?.status === "awaiting_human_review") setActiveTab("review");
      } else if (msg.type === "error") {
        es.close();
        setActiveJob(msg.job);
        refreshAll();
      }
    };
  }

  async function handleEvaluate() {
    if (!scriptContent.trim()) return alert("Vui lòng nhập nội dung kịch bản.");
    setBusyAction("evaluate");
    try {
      const res = await apiFetch("/api/v1/scripts/evaluate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          scriptContent,
          styleGuide: buildStyleGuide(),
          characters: currentPreset?.characters || {},
          apiKeys: getApiKeys(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error);
      setEvaluation(data.evaluation);
    } catch (err: any) {
      alert(`Lỗi chấm điểm: ${err.message}`);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleAdapt() {
    if (!scriptContent.trim()) return alert("Vui lòng nhập nội dung kịch bản.");
    setBusyAction("adapt");
    try {
      const res = await apiFetch("/api/v1/scripts/adapt", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          seriesName,
          episodeName,
          scriptContent,
          characters: currentPreset?.characters || {},
          apiKeys: getApiKeys(),
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || data.error);
      setScriptContent(data.adaptedContent);
      alert("Đã chuyển thể sang dạng Truyện Kể! Bạn có thể bấm Chấm Điểm lại.");
    } catch (err: any) {
      alert(`Lỗi chuyển thể: ${err.message}`);
    } finally {
      setBusyAction(null);
    }
  }

  async function handleSaveScript() {
    if (!scriptContent.trim()) return alert("Kịch bản đang rỗng.");
    const res = await apiFetch("/api/v1/scripts", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        id: currentScriptId,
        seriesName,
        title: episodeName,
        content: scriptContent,
        score: evaluation,
      }),
    });
    const data = await res.json();
    if (res.ok) {
      setCurrentScriptId(data.script.id);
      await refreshAll();
      alert(`Đã lưu phiên bản v${data.version.versionNumber}!`);
    }
  }

  async function handleRunPipeline() {
    if (!scriptContent.trim()) return alert("Vui lòng nhập nội dung kịch bản.");
    const form = new FormData();
    if (bgmFile) form.append("bgmFile", bgmFile);
    form.append(
      "payload",
      JSON.stringify({
        scriptId: currentScriptId,
        seriesName,
        episodeName,
        scriptContent,
        styleGuide: buildStyleGuide(),
        characters: currentPreset?.characters || {},
        humanReview,
        autoAdaptStorytelling: autoAdapt,
        stage: "auto",
        apiKeys: getApiKeys(),
      })
    );
    const res = await apiFetch("/api/v1/episodes/run", { method: "POST", body: form });
    const data = await res.json();
    if (!res.ok) return alert(`Lỗi: ${data.message || data.error}`);
    subscribeJob(data.job);
    refreshAll();
  }

  async function handleRegenShot(sceneId: number, type: "image" | "audio") {
    if (!activeJob) return;
    const res = await apiFetch(`/api/v1/episodes/${activeJob.id}/regen`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ sceneId, type, apiKeys: getApiKeys() }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return alert(`Lỗi: ${err.message || res.statusText}`);
    }
    subscribeJob(activeJob);
  }

  async function handleRenderFinal() {
    if (!activeJob) return;
    const res = await apiFetch(`/api/v1/episodes/${activeJob.id}/render`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ apiKeys: getApiKeys() }),
    });
    if (!res.ok) {
      const err = await res.json().catch(() => ({}));
      return alert(`Lỗi: ${err.message || res.statusText}`);
    }
    subscribeJob(activeJob);
    setActiveTab("editor");
  }

  return (
    <div className="min-h-screen flex flex-col">
      <header className="border-b border-slate-800 bg-slate-900/80 px-6 py-3 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-indigo-600 flex items-center justify-center font-bold">
            AI
          </div>
          <div>
            <h1 className="font-semibold text-base leading-tight">
              AI Video Series Studio
            </h1>
            <p className="text-xs text-slate-400">
              Next.js + NestJS Clean Architecture • Truyện kể • Ken Burns • Hardsub
            </p>
          </div>
        </div>
        <button
          onClick={() => {
            setKeyGemini(localStorage.getItem("byok_gemini") || "");
            setKeyCfAccount(localStorage.getItem("byok_cf_account") || "");
            setKeyCfToken(localStorage.getItem("byok_cf_token") || "");
            setKeyAccess(localStorage.getItem("access_token") || "");
            setKeysModalOpen(true);
          }}
          className="px-3 py-1.5 rounded-lg border border-slate-700 hover:bg-slate-800 text-xs font-medium"
        >
          API Keys (BYOK)
        </button>
      </header>

      <div className="flex-1 grid grid-cols-1 lg:grid-cols-12">
        {/* Sidebar */}
        <aside className="lg:col-span-3 border-r border-slate-800 bg-slate-900/40 p-4 space-y-6">
          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Style Presets
            </h2>
            <select
              value={selectedPresetId}
              onChange={(e) => {
                const p = presets.find((x) => x.id === e.target.value);
                if (p) applyPreset(p);
              }}
              className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm"
            >
              {presets.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
            <p className="text-xs text-slate-400 mt-2">
              Nhân vật: {Object.keys(currentPreset?.characters || {}).join(", ") || "Chưa có"}
            </p>
          </div>

          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Thư viện Kịch bản
            </h2>
            <div className="space-y-2 max-h-56 overflow-y-auto text-xs">
              {scripts.length === 0 && (
                <div className="text-slate-500">Chưa có kịch bản nào được lưu.</div>
              )}
              {scripts.map((s) => {
                const latest = s.versions?.[0];
                return (
                  <button
                    key={s.id}
                    onClick={() => {
                      setCurrentScriptId(s.id);
                      setSeriesName(s.seriesName);
                      setEpisodeName(s.title);
                      setScriptContent(latest?.content || "");
                      if (latest?.score) setEvaluation(latest.score);
                    }}
                    className="w-full text-left p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800"
                  >
                    <div className="flex justify-between font-medium">
                      <span>
                        {s.seriesName}/{s.title}
                      </span>
                      {latest?.score && (
                        <span className="text-amber-400">
                          {latest.score.total_score}/100
                        </span>
                      )}
                    </div>
                    <div className="text-slate-500 mt-0.5">
                      v{latest?.versionNumber || 1}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          <div>
            <h2 className="text-xs font-semibold uppercase tracking-wider text-slate-400 mb-2">
              Lịch sử Jobs
            </h2>
            <div className="space-y-2 max-h-64 overflow-y-auto text-xs">
              {jobs.length === 0 && (
                <div className="text-slate-500">Chưa có job nào.</div>
              )}
              {jobs.slice(0, 15).map((j) => (
                <button
                  key={j.id}
                  onClick={() => {
                    setActiveJob(j);
                    if (j.outputs?.finalVideoUrl) setActiveTab("compare");
                    else if (j.status === "awaiting_human_review") setActiveTab("review");
                  }}
                  className="w-full text-left p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800"
                >
                  <div className="flex justify-between font-medium">
                    <span>
                      {j.seriesName}/{j.episodeName}
                    </span>
                    <span className="text-indigo-400">{j.status}</span>
                  </div>
                  <div className="text-slate-500 mt-0.5">{j.progress || 0}%</div>
                </button>
              ))}
            </div>
          </div>
        </aside>

        {/* Workspace */}
        <main className="lg:col-span-9 p-6 space-y-6">
          <div className="flex gap-2 border-b border-slate-800 pb-3">
            {(
              [
                ["editor", "1. Kịch bản & Chấm điểm"],
                ["review", "2. Duyệt Storyboard"],
                ["compare", "3. Video & So sánh 2 bản"],
              ] as const
            ).map(([id, label]) => (
              <button
                key={id}
                onClick={() => setActiveTab(id)}
                className={`px-4 py-1.5 rounded-lg text-sm font-medium ${
                  activeTab === id
                    ? "bg-indigo-600 text-white"
                    : "bg-slate-800 text-slate-300"
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {activeTab === "editor" && (
            <div className="space-y-5">
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Tên Series</label>
                  <input
                    value={seriesName}
                    onChange={(e) => setSeriesName(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Tên Tập</label>
                  <input
                    value={episodeName}
                    onChange={(e) => setEpisodeName(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  />
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Tỷ lệ</label>
                  <select
                    value={aspectRatio}
                    onChange={(e) => setAspectRatio(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="16:9">16:9 (YouTube / Ngang)</option>
                    <option value="9:16">9:16 (TikTok / Shorts)</option>
                  </select>
                </div>
                <div>
                  <label className="block text-xs text-slate-400 mb-1">Giọng đọc</label>
                  <select
                    value={ttsProvider}
                    onChange={(e) => setTtsProvider(e.target.value)}
                    className="w-full bg-slate-900 border border-slate-700 rounded-lg px-3 py-2 text-sm"
                  >
                    <option value="edge">Edge TTS (Miễn phí)</option>
                    <option value="vbee">Vbee TTS (Phòng thu)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-slate-900/60 border border-slate-800 rounded-xl p-4 text-sm">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={humanReview}
                    onChange={(e) => setHumanReview(e.target.checked)}
                  />
                  <span>
                    Bật <b>human_review</b> (dừng duyệt ảnh)
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoAdapt}
                    onChange={(e) => setAutoAdapt(e.target.checked)}
                  />
                  <span>
                    Tự chuyển thể <b>Truyện Kể</b>
                  </span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={subtitleEnabled}
                    onChange={(e) => setSubtitleEnabled(e.target.checked)}
                  />
                  <span>Burn phụ đề (Hardsub)</span>
                </label>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4 text-xs">
                <div>
                  <label className="block text-slate-400 mb-1">Nhạc nền BGM (.mp3)</label>
                  <input
                    type="file"
                    accept=".mp3,.wav,.m4a"
                    onChange={(e) => setBgmFile(e.target.files?.[0] || null)}
                  />
                </div>
                <div>
                  <label className="block text-slate-400 mb-1">Upload kịch bản (.txt / .md)</label>
                  <input
                    type="file"
                    accept=".txt,.md"
                    onChange={async (e) => {
                      const f = e.target.files?.[0];
                      if (!f) return;
                      setScriptContent(await f.text());
                      setEpisodeName(f.name.replace(/\.[^.]+$/, ""));
                    }}
                  />
                </div>
              </div>

              <textarea
                rows={10}
                value={scriptContent}
                onChange={(e) => setScriptContent(e.target.value)}
                placeholder="Dán kịch bản vào đây hoặc tải file .txt/.md..."
                className="w-full bg-slate-900 border border-slate-700 rounded-xl p-3 text-sm font-mono"
              />

              <div className="flex flex-wrap gap-3">
                <button
                  disabled={busyAction !== null}
                  onClick={handleEvaluate}
                  className="px-4 py-2 rounded-lg bg-amber-600 hover:bg-amber-500 text-sm font-medium disabled:opacity-50"
                >
                  {busyAction === "evaluate" ? "Đang chấm..." : "Chấm Điểm Kịch Bản (100đ)"}
                </button>
                <button
                  disabled={busyAction !== null}
                  onClick={handleAdapt}
                  className="px-4 py-2 rounded-lg bg-sky-600 hover:bg-sky-500 text-sm font-medium disabled:opacity-50"
                >
                  {busyAction === "adapt" ? "Đang chuyển thể..." : "Chuyển Thể Truyện Kể"}
                </button>
                <button
                  onClick={handleSaveScript}
                  className="px-4 py-2 rounded-lg border border-slate-700 hover:bg-slate-800 text-sm font-medium"
                >
                  Lưu Kịch Bản
                </button>
                <button
                  onClick={handleRunPipeline}
                  className="ml-auto px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold"
                >
                  Xuất Video
                </button>
              </div>

              {evaluation && (
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                  <div className="flex justify-between items-center">
                    <div className="font-semibold">
                      Điểm: <span className="text-amber-400">{evaluation.total_score}/100</span>{" "}
                      <span className="ml-2 text-xs px-2 py-0.5 rounded bg-slate-800">
                        {evaluation.verdict}
                      </span>
                    </div>
                    <div className="text-xs text-slate-400">
                      ~{evaluation.estimated_shots} shots • ~{evaluation.estimated_duration_minutes} phút
                    </div>
                  </div>
                  <div className="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
                    <div className="bg-slate-950 p-2 rounded">Nhịp độ: {evaluation.breakdown.pacing}/20</div>
                    <div className="bg-slate-950 p-2 rounded">Truyện kể: {evaluation.breakdown.narrative_flow}/20</div>
                    <div className="bg-slate-950 p-2 rounded">Ảnh tĩnh: {evaluation.breakdown.visual_stillness}/20</div>
                    <div className="bg-slate-950 p-2 rounded">Nhân vật: {evaluation.breakdown.character_consistency}/20</div>
                    <div className="bg-slate-950 p-2 rounded">TTS Việt: {evaluation.breakdown.tts_readability}/20</div>
                  </div>
                  {evaluation.warnings.length > 0 && (
                    <div className="text-xs text-rose-300">
                      <b>Cảnh báo:</b> {evaluation.warnings.join(" • ")}
                    </div>
                  )}
                </div>
              )}

              {activeJob && (
                <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-2">
                  <div className="flex justify-between text-xs">
                    <span className="font-medium text-indigo-400">
                      {activeJob.status} ({activeJob.stage})
                    </span>
                    <span>{activeJob.progress || 0}%</span>
                  </div>
                  <div className="w-full bg-slate-800 rounded-full h-2 overflow-hidden">
                    <div
                      className="bg-indigo-500 h-2 transition-all"
                      style={{ width: `${activeJob.progress || 0}%` }}
                    />
                  </div>
                  <pre className="text-xs text-slate-400 bg-slate-950 p-3 rounded-lg max-h-48 overflow-y-auto whitespace-pre-wrap">
                    {(activeJob.logs || []).join("\n")}
                  </pre>
                </div>
              )}
            </div>
          )}

          {activeTab === "review" && (
            <div className="space-y-4">
              <div className="flex items-center justify-between">
                <p className="text-sm text-slate-400">
                  Duyệt từng shot trước khi render. Bấm Tạo lại nếu cần sửa.
                </p>
                <button
                  onClick={handleRenderFinal}
                  className="px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-sm font-semibold"
                >
                  Render Final Video
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {(activeJob?.outputs?.storyboard || []).map((s: any) => {
                  const idStr = String(s.scene_id).padStart(3, "0");
                  const base = activeJob?.outputs?.mediaBaseUrl;
                  return (
                    <div
                      key={s.scene_id}
                      className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3"
                    >
                      <div className="flex justify-between text-xs text-slate-400">
                        <span className="font-semibold text-indigo-400">
                          Shot #{s.scene_id} • {s.character_ref}
                        </span>
                        <span>{s.camera_effect}</span>
                      </div>
                      <img
                        src={`${base}/images/scene_${idStr}.png`}
                        alt={`Shot ${s.scene_id}`}
                        className="w-full h-48 object-cover rounded-lg bg-slate-950"
                      />
                      <p className="text-xs text-slate-200">{s.narration}</p>
                      <audio controls src={`${base}/audio/scene_${idStr}.mp3`} className="w-full h-8" />
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleRegenShot(s.scene_id, "image")}
                          className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs"
                        >
                          Tạo lại Ảnh
                        </button>
                        <button
                          onClick={() => handleRegenShot(s.scene_id, "audio")}
                          className="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs"
                        >
                          Tạo lại Giọng
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === "compare" && (
            <div className="space-y-4">
              {!activeJob?.outputs?.finalVideoUrl ? (
                <div className="text-sm text-slate-400">
                  Chưa có video nào được render trong phiên này.
                </div>
              ) : (
                <>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                      <div className="flex justify-between items-center">
                        <h3 className="font-semibold text-emerald-400">
                          Dạng 1: Hardsub (_final.mp4)
                        </h3>
                        <a
                          href={activeJob.outputs.finalVideoUrl}
                          download
                          className="text-xs text-indigo-400 hover:underline"
                        >
                          Tải MP4
                        </a>
                      </div>
                      <video
                        controls
                        src={activeJob.outputs.finalVideoUrl}
                        className="w-full rounded-lg bg-black"
                      />
                    </div>
                    <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
                      <div className="flex justify-between items-center">
                        <h3 className="font-semibold text-sky-400">
                          Dạng 2: Clean Cinema (_clean.mp4)
                        </h3>
                        {activeJob.outputs.cleanVideoUrl && (
                          <a
                            href={activeJob.outputs.cleanVideoUrl}
                            download
                            className="text-xs text-indigo-400 hover:underline"
                          >
                            Tải MP4
                          </a>
                        )}
                      </div>
                      {activeJob.outputs.cleanVideoUrl && (
                        <video
                          controls
                          src={activeJob.outputs.cleanVideoUrl}
                          className="w-full rounded-lg bg-black"
                        />
                      )}
                    </div>
                  </div>
                  <div className="flex gap-4">
                    {activeJob.outputs.srtUrl && (
                      <a
                        href={activeJob.outputs.srtUrl}
                        download
                        className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                      >
                        Tải phụ đề (.srt)
                      </a>
                    )}
                    {activeJob.outputs.comparisonReportUrl && (
                      <a
                        href={activeJob.outputs.comparisonReportUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs"
                      >
                        Xem báo cáo so sánh (.md)
                      </a>
                    )}
                  </div>
                </>
              )}
            </div>
          )}
        </main>
      </div>

      {keysModalOpen && (
        <div className="fixed inset-0 bg-black/70 flex items-center justify-center p-4 z-50">
          <div className="bg-slate-900 border border-slate-700 rounded-xl max-w-md w-full p-5 space-y-4">
            <h3 className="font-semibold">Cấu hình API Keys (BYOK)</h3>
            <p className="text-xs text-slate-400">
              Lưu trên trình duyệt. Để trống nếu dùng .env của server.
            </p>
            <div className="space-y-3 text-sm">
              <input
                type="password"
                value={keyGemini}
                onChange={(e) => setKeyGemini(e.target.value)}
                placeholder="GEMINI_API_KEY"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2"
              />
              <input
                type="text"
                value={keyCfAccount}
                onChange={(e) => setKeyCfAccount(e.target.value)}
                placeholder="CF_ACCOUNT_ID"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2"
              />
              <input
                type="password"
                value={keyCfToken}
                onChange={(e) => setKeyCfToken(e.target.value)}
                placeholder="CF_API_TOKEN"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2"
              />
              <input
                type="password"
                value={keyAccess}
                onChange={(e) => setKeyAccess(e.target.value)}
                placeholder="Access token của server (nếu được yêu cầu)"
                className="w-full bg-slate-950 border border-slate-700 rounded-lg px-3 py-2"
              />
            </div>
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setKeysModalOpen(false)}
                className="px-3 py-1.5 rounded-lg border border-slate-700 text-xs"
              >
                Đóng
              </button>
              <button
                onClick={() => {
                  localStorage.setItem("byok_gemini", keyGemini.trim());
                  localStorage.setItem("byok_cf_account", keyCfAccount.trim());
                  localStorage.setItem("byok_cf_token", keyCfToken.trim());
                  localStorage.setItem("access_token", keyAccess.trim());
                  setKeysModalOpen(false);
                }}
                className="px-3 py-1.5 rounded-lg bg-indigo-600 text-xs font-medium"
              >
                Lưu Keys
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
