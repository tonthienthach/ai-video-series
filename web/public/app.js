const state = {
  presets: [],
  currentPreset: null,
  currentScriptId: null,
  currentJobId: null,
  eventSource: null,
};

const $ = (id) => document.getElementById(id);

function getApiKeys() {
  return {
    geminiApiKey: localStorage.getItem("byok_gemini") || "",
    cfAccountId: localStorage.getItem("byok_cf_account") || "",
    cfApiToken: localStorage.getItem("byok_cf_token") || "",
    ttsProvider: $("ttsProvider").value,
  };
}

// Tabs
document.querySelectorAll(".tab-btn").forEach((btn) => {
  btn.addEventListener("click", () => switchTab(btn.dataset.tab));
});

function switchTab(tabName) {
  document.querySelectorAll(".tab-btn").forEach((b) => {
    const active = b.dataset.tab === tabName;
    b.className = `tab-btn px-4 py-1.5 rounded-lg text-sm font-medium ${
      active ? "bg-indigo-600 text-white" : "bg-slate-800 text-slate-300"
    }`;
  });
  document.querySelectorAll(".tab-panel").forEach((p) => {
    p.classList.toggle("hidden", p.id !== `tab-${tabName}`);
  });
}

// BYOK Modal
$("btnOpenKeys").onclick = () => {
  $("keyGemini").value = localStorage.getItem("byok_gemini") || "";
  $("keyCfAccount").value = localStorage.getItem("byok_cf_account") || "";
  $("keyCfToken").value = localStorage.getItem("byok_cf_token") || "";
  $("keysModal").classList.remove("hidden");
};
$("btnCloseKeys").onclick = () => $("keysModal").classList.add("hidden");
$("btnSaveKeys").onclick = () => {
  localStorage.setItem("byok_gemini", $("keyGemini").value.trim());
  localStorage.setItem("byok_cf_account", $("keyCfAccount").value.trim());
  localStorage.setItem("byok_cf_token", $("keyCfToken").value.trim());
  $("keysModal").classList.add("hidden");
};

// Load Presets
async function loadPresets() {
  const res = await fetch("/api/v1/presets");
  const data = await res.json();
  state.presets = data.presets || [];
  const select = $("presetSelect");
  select.innerHTML = state.presets
    .map((p) => `<option value="${p.id}">${p.name}</option>`)
    .join("");

  select.onchange = () => applyPreset(select.value);
  if (state.presets.length > 0) {
    const preferred =
      state.presets.find((p) => p.id === "vu-tru-tro-tan") || state.presets[0];
    select.value = preferred.id;
    applyPreset(preferred.id);
  }
}

function applyPreset(presetId) {
  const preset = state.presets.find((p) => p.id === presetId);
  if (!preset) return;
  state.currentPreset = preset;
  $("seriesName").value = preset.id === "default" ? "custom-series" : preset.id;
  $("aspectRatio").value = preset.styleGuide?.aspect_ratio || "16:9";
  $("ttsProvider").value = preset.styleGuide?.tts_provider || "edge";
  $("humanReviewToggle").checked = Boolean(preset.styleGuide?.human_review);
  $("autoAdaptToggle").checked = preset.styleGuide?.auto_adapt_storytelling !== false;
  $("subtitleEnabled").checked = preset.styleGuide?.subtitle?.enabled !== false;
  const charNames = Object.keys(preset.characters || {}).join(", ");
  $("presetDesc").textContent = `Nhân vật: ${charNames || "Chưa có"}`;
}

// Load Scripts Library
async function loadScripts() {
  const res = await fetch("/api/v1/scripts");
  const data = await res.json();
  const list = $("scriptLibraryList");
  const scripts = data.scripts || [];
  if (scripts.length === 0) {
    list.innerHTML = `<div class="text-slate-500">Chưa có kịch bản nào được lưu.</div>`;
    return;
  }
  list.innerHTML = scripts
    .map((s) => {
      const latest = s.versions?.[0];
      const scoreBadge = latest?.score
        ? `<span class="px-1.5 py-0.5 rounded bg-amber-900/60 text-amber-300">${latest.score.total_score}/100</span>`
        : "";
      return `
        <button data-script-id="${s.id}" class="w-full text-left p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800">
          <div class="flex justify-between items-center font-medium text-slate-200">
            <span>${s.seriesName}/${s.title}</span>
            ${scoreBadge}
          </div>
          <div class="text-slate-500 mt-0.5">v${latest?.versionNumber || 1} • ${new Date(s.updatedAt).toLocaleString("vi-VN")}</div>
        </button>`;
    })
    .join("");

  list.querySelectorAll("button").forEach((btn) => {
    btn.onclick = () => {
      const found = scripts.find((x) => x.id === btn.dataset.scriptId);
      if (!found) return;
      state.currentScriptId = found.id;
      $("seriesName").value = found.seriesName;
      $("episodeName").value = found.title;
      $("scriptContent").value = found.versions?.[0]?.content || "";
      if (found.versions?.[0]?.score) {
        renderScoreCard(found.versions[0].score);
      }
    };
  });
}

// Load Jobs
async function loadJobs() {
  const res = await fetch("/api/v1/jobs");
  const data = await res.json();
  const list = $("jobsList");
  const jobs = data.jobs || [];
  if (jobs.length === 0) {
    list.innerHTML = `<div class="text-slate-500">Chưa có job nào.</div>`;
    return;
  }
  list.innerHTML = jobs
    .slice(0, 15)
    .map((j) => {
      const color =
        j.status === "completed"
          ? "text-emerald-400"
          : j.status === "failed"
          ? "text-rose-400"
          : "text-amber-400";
      return `
        <button data-job-id="${j.id}" class="w-full text-left p-2 rounded-lg bg-slate-900 hover:bg-slate-800 border border-slate-800">
          <div class="flex justify-between font-medium">
            <span>${j.seriesName}/${j.episodeName}</span>
            <span class="${color}">${j.status}</span>
          </div>
          <div class="text-slate-500 mt-0.5">${j.progress || 0}% • ${new Date(j.updatedAt).toLocaleTimeString("vi-VN")}</div>
        </button>`;
    })
    .join("");

  list.querySelectorAll("button").forEach((btn) => {
    btn.onclick = async () => {
      const r = await fetch(`/api/v1/jobs/${btn.dataset.jobId}`);
      const d = await r.json();
      if (d.job) handleJobState(d.job);
    };
  });
}

// Upload local script file
$("scriptFileInput").onchange = async (e) => {
  const file = e.target.files?.[0];
  if (!file) return;
  $("scriptContent").value = await file.text();
  $("episodeName").value = file.name.replace(/\.[^.]+$/, "");
};

function buildCurrentStyleGuide() {
  const base = structuredClone(state.currentPreset?.styleGuide || {});
  base.aspect_ratio = $("aspectRatio").value;
  base.tts_provider = $("ttsProvider").value;
  base.human_review = $("humanReviewToggle").checked;
  base.auto_adapt_storytelling = $("autoAdaptToggle").checked;
  base.subtitle = { ...(base.subtitle || {}), enabled: $("subtitleEnabled").checked };
  return base;
}

// Evaluate Script
$("btnEvaluate").onclick = async () => {
  const scriptContent = $("scriptContent").value.trim();
  if (!scriptContent) return alert("Vui lòng nhập nội dung kịch bản.");
  $("btnEvaluate").disabled = true;
  $("btnEvaluate").textContent = "Đang chấm điểm...";
  try {
    const res = await fetch("/api/v1/scripts/evaluate", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        scriptContent,
        styleGuide: buildCurrentStyleGuide(),
        characters: state.currentPreset?.characters || {},
        apiKeys: getApiKeys(),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    renderScoreCard(data.evaluation);
  } catch (err) {
    alert(`Lỗi chấm điểm: ${err.message}`);
  } finally {
    $("btnEvaluate").disabled = false;
    $("btnEvaluate").textContent = "Chấm Điểm Kịch Bản (100đ)";
  }
};

function renderScoreCard(ev) {
  const box = $("scoreCard");
  box.classList.remove("hidden");
  const badge =
    ev.verdict === "READY_FOR_PREPARE"
      ? `<span class="px-2 py-0.5 rounded bg-emerald-900/70 text-emerald-300 text-xs">ĐẠT CHUẨN</span>`
      : `<span class="px-2 py-0.5 rounded bg-amber-900/70 text-amber-300 text-xs">NÊN CHUYỂN THỂ TRUYỆN KỂ</span>`;

  box.innerHTML = `
    <div class="flex items-center justify-between">
      <div class="font-semibold text-base">Điểm kịch bản: <span class="text-amber-400">${ev.total_score}/100</span> ${badge}</div>
      <div class="text-xs text-slate-400">Ước tính: ${ev.estimated_shots} shots • ~${ev.estimated_duration_minutes} phút</div>
    </div>
    <div class="grid grid-cols-2 md:grid-cols-5 gap-2 text-xs">
      <div class="bg-slate-950 p-2 rounded">Nhịp độ: <b>${ev.breakdown.pacing}/20</b></div>
      <div class="bg-slate-950 p-2 rounded">Truyện kể: <b>${ev.breakdown.narrative_flow}/20</b></div>
      <div class="bg-slate-950 p-2 rounded">Ảnh tĩnh: <b>${ev.breakdown.visual_stillness}/20</b></div>
      <div class="bg-slate-950 p-2 rounded">Nhân vật: <b>${ev.breakdown.character_consistency}/20</b></div>
      <div class="bg-slate-950 p-2 rounded">TTS Việt: <b>${ev.breakdown.tts_readability}/20</b></div>
    </div>
    ${
      ev.warnings?.length
        ? `<div class="text-xs text-rose-300"><b>Cảnh báo:</b> ${ev.warnings.join(" • ")}</div>`
        : ""
    }
    ${
      ev.suggestions?.length
        ? `<div class="text-xs text-slate-300"><b>Gợi ý:</b> ${ev.suggestions.join(" • ")}</div>`
        : ""
    }
  `;
}

// Adapt Storytelling
$("btnAdapt").onclick = async () => {
  const scriptContent = $("scriptContent").value.trim();
  if (!scriptContent) return alert("Vui lòng nhập nội dung kịch bản.");
  $("btnAdapt").disabled = true;
  $("btnAdapt").textContent = "Đang chuyển thể...";
  try {
    const res = await fetch("/api/v1/scripts/adapt", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        seriesName: $("seriesName").value.trim(),
        episodeName: $("episodeName").value.trim(),
        scriptContent,
        characters: state.currentPreset?.characters || {},
        apiKeys: getApiKeys(),
      }),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error);
    $("scriptContent").value = data.adaptedContent;
    alert("Đã chuyển thể sang dạng Truyện Kể! Bạn có thể bấm Chấm Điểm lại để kiểm tra.");
  } catch (err) {
    alert(`Lỗi chuyển thể: ${err.message}`);
  } finally {
    $("btnAdapt").disabled = false;
    $("btnAdapt").textContent = "Chuyển Thể Truyện Kể";
  }
};

// Save Script
$("btnSaveScript").onclick = async () => {
  const content = $("scriptContent").value.trim();
  if (!content) return alert("Kịch bản đang rỗng.");
  const res = await fetch("/api/v1/scripts", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      id: state.currentScriptId,
      seriesName: $("seriesName").value.trim(),
      title: $("episodeName").value.trim(),
      content,
    }),
  });
  const data = await res.json();
  if (res.ok) {
    state.currentScriptId = data.script.id;
    await loadScripts();
    alert(`Đã lưu phiên bản v${data.version.versionNumber}!`);
  }
};

// Run Pipeline
$("btnRunPipeline").onclick = async () => {
  const scriptContent = $("scriptContent").value.trim();
  if (!scriptContent) return alert("Vui lòng nhập nội dung kịch bản.");

  const formData = new FormData();
  const bgm = $("bgmFile").files?.[0];
  if (bgm) formData.append("bgmFile", bgm);

  formData.append(
    "payload",
    JSON.stringify({
      scriptId: state.currentScriptId,
      seriesName: $("seriesName").value.trim(),
      episodeName: $("episodeName").value.trim(),
      scriptContent,
      styleGuide: buildCurrentStyleGuide(),
      characters: state.currentPreset?.characters || {},
      humanReview: $("humanReviewToggle").checked,
      autoAdaptStorytelling: $("autoAdaptToggle").checked,
      stage: "auto",
      apiKeys: getApiKeys(),
    })
  );

  const res = await fetch("/api/v1/episodes/run", {
    method: "POST",
    body: formData,
  });
  const data = await res.json();
  if (!res.ok) return alert(`Lỗi: ${data.error}`);

  subscribeJob(data.job.id);
  loadScripts();
  loadJobs();
};

function subscribeJob(jobId) {
  state.currentJobId = jobId;
  $("progressBox").classList.remove("hidden");
  $("progressLogs").textContent = "";
  if (state.eventSource) state.eventSource.close();

  const es = new EventSource(`/api/v1/jobs/${jobId}/events`);
  state.eventSource = es;

  es.onmessage = (e) => {
    const msg = JSON.parse(e.data);
    if (msg.type === "progress") {
      $("progressStatus").textContent = `Đang chạy: ${msg.stage || "..."}`;
      if (msg.progress !== undefined) {
        $("progressBar").style.width = `${msg.progress}%`;
        $("progressPercent").textContent = `${msg.progress}%`;
      }
      if (msg.logs) {
        $("progressLogs").textContent = msg.logs.join("\n");
        $("progressLogs").scrollTop = $("progressLogs").scrollHeight;
      }
    } else if (msg.type === "done") {
      es.close();
      handleJobState(msg.job);
      loadJobs();
    } else if (msg.type === "error") {
      es.close();
      $("progressStatus").textContent = `Lỗi: ${msg.error}`;
      loadJobs();
    }
  };
}

function handleJobState(job) {
  state.currentJobId = job.id;
  $("progressBox").classList.remove("hidden");
  $("progressStatus").textContent = `Trạng thái: ${job.status}`;
  $("progressBar").style.width = `${job.progress || 0}%`;
  $("progressPercent").textContent = `${job.progress || 0}%`;
  if (job.logs) $("progressLogs").textContent = job.logs.join("\n");

  if (job.outputs?.storyboard) {
    renderStoryboardReview(job);
  }
  if (job.outputs?.finalVideoUrl) {
    renderComparison(job);
    switchTab("compare");
  } else if (job.status === "awaiting_human_review") {
    switchTab("review");
  }
}

function renderStoryboardReview(job) {
  const grid = $("storyboardGrid");
  const base = job.outputs.mediaBaseUrl;
  grid.innerHTML = job.outputs.storyboard
    .map((s) => {
      const idStr = String(s.scene_id).padStart(3, "0");
      const imgUrl = `${base}/images/scene_${idStr}.png?t=${Date.now()}`;
      const audioUrl = `${base}/audio/scene_${idStr}.mp3?t=${Date.now()}`;
      return `
        <div class="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
          <div class="flex justify-between text-xs text-slate-400">
            <span class="font-semibold text-indigo-400">Shot #${s.scene_id} • ${s.character_ref}</span>
            <span>${s.camera_effect}</span>
          </div>
          <img src="${imgUrl}" class="w-full h-48 object-cover rounded-lg bg-slate-950" />
          <p class="text-xs text-slate-200">${s.narration}</p>
          <audio controls src="${audioUrl}" class="w-full h-8"></audio>
          <div class="flex gap-2">
            <button onclick="regenShot(${s.scene_id}, 'image')" class="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs">Tạo lại Ảnh</button>
            <button onclick="regenShot(${s.scene_id}, 'audio')" class="px-3 py-1 rounded bg-slate-800 hover:bg-slate-700 text-xs">Tạo lại Giọng</button>
          </div>
        </div>`;
    })
    .join("");
}

window.regenShot = async (sceneId, type) => {
  if (!state.currentJobId) return;
  await fetch(`/api/v1/episodes/${state.currentJobId}/regen`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ sceneId, type, apiKeys: getApiKeys() }),
  });
  subscribeJob(state.currentJobId);
};

$("btnRenderFinal").onclick = async () => {
  if (!state.currentJobId) return;
  await fetch(`/api/v1/episodes/${state.currentJobId}/render`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ apiKeys: getApiKeys() }),
  });
  subscribeJob(state.currentJobId);
  switchTab("editor");
};

function renderComparison(job) {
  const out = job.outputs;
  $("compareContent").innerHTML = `
    <div class="grid grid-cols-1 md:grid-cols-2 gap-6">
      <div class="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div class="flex justify-between items-center">
          <h3 class="font-semibold text-emerald-400">Dạng 1: Hardsub (_final.mp4)</h3>
          <a href="${out.finalVideoUrl}" download class="text-xs text-indigo-400 hover:underline">Tải MP4</a>
        </div>
        <video controls src="${out.finalVideoUrl}" class="w-full rounded-lg bg-black"></video>
      </div>
      <div class="bg-slate-900 border border-slate-800 rounded-xl p-4 space-y-3">
        <div class="flex justify-between items-center">
          <h3 class="font-semibold text-sky-400">Dạng 2: Clean Cinema (_clean.mp4)</h3>
          <a href="${out.cleanVideoUrl}" download class="text-xs text-indigo-400 hover:underline">Tải MP4</a>
        </div>
        <video controls src="${out.cleanVideoUrl}" class="w-full rounded-lg bg-black"></video>
      </div>
    </div>
    <div class="flex gap-4 mt-4">
      ${out.srtUrl ? `<a href="${out.srtUrl}" download class="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs">Tải phụ đề (.srt)</a>` : ""}
      ${out.comparisonReportUrl ? `<a href="${out.comparisonReportUrl}" target="_blank" class="px-4 py-2 rounded-lg bg-slate-800 hover:bg-slate-700 text-xs">Xem báo cáo so sánh (.md)</a>` : ""}
    </div>
  `;
}

$("btnRefreshScripts").onclick = loadScripts;
$("btnRefreshJobs").onclick = loadJobs;

loadPresets();
loadScripts();
loadJobs();
