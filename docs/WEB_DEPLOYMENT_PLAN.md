# KẾ HOẠCH TRIỂN KHAI WEB PUBLIC — AI VIDEO SERIES

Tài liệu này mô tả kiến trúc, toàn bộ đầu vào cần thiết, các thành phần kỹ thuật và lộ trình từng bước để đưa dự án CLI `ai-video-series` lên thành **ứng dụng Web hoàn chỉnh**: người dùng chỉ cần nhập kịch bản + chọn cấu hình là hệ thống tự động phân cảnh, tạo giọng đọc, sinh ảnh, dựng chuyển động Ken Burns, burn phụ đề và xuất video.

---

## 1. Tại sao không chạy trực tiếp trên Serverless thông thường?

Pipeline hiện tại (`src/editor.js`) dùng **FFmpeg `zoompan` + `libass` hardsub** để dựng hàng chục clip (ví dụ 83 shots ≈ 8–10 phút video mất 2–5 phút xử lý CPU).  
Các nền tảng Serverless (Vercel Functions, Netlify Functions) thường giới hạn timeout **10–60 giây** và thiếu bộ nhớ/ổ đĩa tạm.  
Vì vậy, kiến trúc chuẩn để public ổn định là **Web Frontend + API/Queue + Worker Node.js có FFmpeg**.

```
[Web UI (Next.js / React)]
        │  1. Gửi Job (Kịch bản + Style + Characters + BGM)
        ▼
[Backend API (Node.js / Fastify)] ──► [Database (PostgreSQL / SQLite)]
        │  2. Đẩy job vào hàng đợi        (Lưu trạng thái, storyboard, URL video)
        ▼
[Job Queue (Redis + BullMQ)]
        │  3. Worker nhận job theo từng bước:
        ▼     - Stage 1 (prepare): director.js + tts.js + generator.js
[Video Worker (Docker + FFmpeg)] ──► [Object Storage (Cloudflare R2 / S3)]
                                          (Lưu ảnh, mp3, final.mp4, clean.mp4, .srt)
```

---

## 2. Đầu vào trên Web: Ngoài Kịch Bản cần những gì?

Để xuất ra được 1 tập video hoàn chỉnh đúng ý và không bị lệch phong cách giữa các tập, giao diện Web cần thu thập **5 nhóm đầu vào** sau:

### Nhóm 1: Kịch bản & Thông tin tập (Bắt buộc)
- **Nội dung kịch bản (`script_content`):** Dán trực tiếp hoặc upload file `.txt` / `.md`.
- **Tên Series (`series_name`):** Dùng để gom nhóm các tập cùng vũ trụ (ví dụ: `vu-tru-tro-tan`).
- **Tên Tập (`episode_name`):** Ví dụ `tap_01`, `tap_02`.

### Nhóm 2: Phong cách Hình ảnh & Khung hình (`Style Guide`)
Người dùng có thể chọn **Preset có sẵn** (như *Ashes of the Universe — 3D Sci-Fi 16:9*, *Anime 9:16*) hoặc tùy chỉnh:
- **Tỷ lệ khung hình (`aspect_ratio`):** `16:9` (YouTube/Phim dài) hoặc `9:16` (TikTok/Shorts/Reels).
- **Phong cách chủ đạo (`visual_style`):** Mô tả art direction (ví dụ: 3D animated sci-fi, màu sắc, ánh sáng).
- **Hậu tố ép style (`prompt_suffix`) & Ràng buộc cấm (`negative_constraints`):** Tránh anime/2D/watermark.
- **Tài liệu Style chuẩn (`style_doc`):** Tùy chọn đính kèm/chọn file Master Visual Style.

### Nhóm 3: Hồ sơ Nhân vật (`Character Bible` — Chống lệch giữa các tập)
- **Danh sách nhân vật của Series:**
  - `name` (Key khớp với lời thoại trong kịch bản, ví dụ: `Aria Voss`, `Kael Ren`, `Narrator`).
  - `visual_lock`: Mô tả ngoại hình + trang phục cố định bằng tiếng Anh (tóc, mắt, vết sẹo/nốt ruồi, quân phục).
  - `strict_character_lock` (`true/false`): Tự động khóa `visual_lock` vào mọi shot của nhân vật đó.
  - **Cấu hình giọng riêng cho từng nhân vật:** `voice_code` (Edge/Vbee), `rate` (tốc độ), `pitch` (cao độ).

### Nhóm 4: Âm thanh & Nhạc nền (`Audio & BGM`)
- **Bộ đọc TTS (`tts_provider`):** `edge` (miễn phí) hoặc `vbee` (giọng Việt phòng thu).
- **Nhạc nền (`bgm_file`):** Upload file `.mp3` hoặc chọn từ thư viện BGM có sẵn của Web.
- **Âm lượng nhạc nền (`bgm_volume`):** Thanh trượt `0.0` – `1.0` (khuyến nghị `0.10` – `0.20` để không át giọng đọc).

### Nhóm 5: Phụ đề, Tự động hóa & Xuất bản (`Subtitle, Mode & Export`)
- **Chế độ duyệt thủ công (`human_review`):**
  - `false` *(Mặc định trên Web)*: Chạy một mạch **Input → Output** không dừng hỏi lại.
  - `true`: Tạm dừng sau `prepare` để người dùng vào Storyboard Review Studio duyệt/tạo lại từng shot trước khi `render`.
- **Tự động chuyển thể Truyện kể (`auto_adapt_storytelling`):** `true` / `false` (tự động chuyển kịch bản phim diễn thật sang văn phong Truyện kể 10–18s/shot).
- **Bật/tắt phụ đề cứng (`subtitle.enabled`):** `true` / `false`.
- **Giao diện chữ:** `font_name`, `font_size`, `max_chars_per_line`, `primary_color`, `outline_color`, `margin_v`.
- **Xuất kèm bản đối chiếu (`auto_compare`):** Tự động xuất thêm `<tap>_clean.mp4` (không burn chữ) + `<tap>_comparison_report.md` để so sánh 2 dạng trước khi chốt đăng.

### Nhóm 6: API Keys (Khi Public cho nhiều người dùng)
- **Mô hình BYOK (Bring Your Own Key — khuyến nghị khi public miễn phí):** Người dùng tự nhập `GEMINI_API_KEY`, `CF_ACCOUNT_ID`, `CF_API_TOKEN` (và `VBEE_*` nếu dùng Vbee) vào phần Settings trên trình duyệt (lưu mã hóa hoặc gửi theo session, không lưu plaintext).
- **Hoặc Mô hình Quota Hệ thống:** Chủ web nạp key chung + gắn hệ thống credit/giới hạn lượt tạo mỗi ngày cho từng user.

---

## 3. Chi tiết từng phần cần xây dựng

### Phần A: Frontend (Web App)
- **Công nghệ đề xuất:** Next.js (App Router) + Tailwind CSS.
- **Các màn hình chính:**
  1. **Project / Series Manager:** Tạo Series mới, lưu bộ `Style Guide` + `Character Bible` dùng chung cho nhiều tập.
  2. **New Episode Form & Chấm Điểm Kịch Bản (Script Evaluator):**
     - Nhập/upload kịch bản, chọn BGM, chỉnh phụ đề, bật/tắt `human_review`.
     - **Tính năng Chấm Điểm Kịch Bản (trước khi chạy tốn quota ảnh):**
       - Chấm theo **Rubric 100 điểm** (5 tiêu chí × 20đ):
         1. *Nhịp độ Shot (Pacing):* Phát hiện thoại 2–5 chữ rời rạc gây cắt cảnh giật (< 4s/shot).
         2. *Văn phong Truyện kể (Narrative Flow):* Tỷ lệ `Narrator` vs Thoại (~70/30).
         3. *Khả thi Ảnh tĩnh (Visual Stillness):* Mức độ rõ nét của từng khung hình Ken Burns.
         4. *Khớp Nhân vật (Character Consistency):* Kiểm tra tên nhân vật đã có `visual_lock` và giọng riêng chưa.
         5. *Tối ưu TTS tiếng Việt:* Dấu ngắt nghỉ, loại bỏ ghi chú sân khấu thừa.
       - Hiển thị bảng điểm, danh sách cảnh báo từng đoạn và nút 1-click **"Tự động chuyển thể sang Truyện kể"** (hoặc bấm **"Chạy thẳng ra Video"** khi `human_review = false`).
  3. **Storyboard Review Studio (Khi bật `human_review = true`):**
     - Hiển thị bảng danh sách các shot từ `storyboard.json`.
     - Cho phép nghe thử `.mp3`, xem trước `.png` của từng shot, sửa `narration` hoặc `image_prompt`, bấm **"Tạo lại ảnh"** / **"Tạo lại giọng"** cho riêng shot bị lỗi (`--regen-image`, `--regen-audio`).
  4. **Render & Comparison View:**
     - Thanh tiến độ realtime (SSE/WebSocket) khi FFmpeg đang dựng từng shot.
     - Trình phát video so sánh 2 bản (`_final.mp4` Hardsub vs `_clean.mp4` Clean Cinema) + nút tải `.mp4` và `.srt`.

### Phần B: Backend API & Refactor Code lõi (`src/`)
Code lõi hiện tại đã tách module rất sạch (`director.js`, `tts.js`, `generator.js`, `editor.js`, `reviewer.js`). Để chạy trên Web Backend, chỉ cần nâng cấp nhẹ:
1. **Thêm `onProgress(event)` callback** vào các hàm trong `src/` (thay vì chỉ `console.log`) để đẩy tiến độ về Frontend qua SSE/WebSocket (ví dụ: `{ stage: "prepare", current: 15, total: 83, message: "Đã tạo scene_015.png" }`).
2. **Thay `process.env` cứng bằng tham số `credentials` truyền vào từng job:** Cho phép mỗi user dùng API key riêng (BYOK) mà không xung đột giữa các request chạy song song.
3. **API Endpoints tối thiểu (`/api/v1`):**
   - `POST /api/v1/scripts/evaluate` — Chấm điểm kịch bản theo Rubric 100đ + trả về cảnh báo chi tiết (chạy nhanh bằng Gemini, không tốn quota tạo ảnh).
   - `POST /api/v1/scripts/adapt` — Tự động chuyển thể kịch bản sang dạng Truyện kể (`src/scriptReviewer.js`).
   - `POST /api/v1/episodes/:id/run` — Chạy một mạch `auto` khi `human_review = false` (Input → Output).
   - `POST /api/v1/episodes/:id/prepare` — Đẩy job Stage 1 vào BullMQ (khi `human_review = true`).
   - `POST /api/v1/episodes/:id/regen` — Tạo lại 1 shot (`image` hoặc `audio`).
   - `POST /api/v1/episodes/:id/render` — Đẩy job Stage 2 (FFmpeg Ken Burns + Hardsub + Compare).
   - `GET /api/v1/episodes/:id/status` (hoặc SSE `/events`) — Theo dõi tiến độ & lấy link video.

### Phần C: Video Worker & Hạ tầng Docker
- **Containerization (`Dockerfile`):**
  - Base image `node:20-bookworm-slim`.
  - Cài `ffmpeg` hệ thống hoặc dùng `ffmpeg-static`, **BẮT BUỘC cài font hỗ trợ tiếng Việt** (như `fonts-dejavu`, `fonts-liberation`, `fonts-noto-core`) + `fontconfig` để bộ lọc `libass` (`subtitles`) render chuẩn dấu tiếng Việt trên Linux!
- **Object Storage (Cloudflare R2 hoặc AWS S3):**
  - Lưu trữ `images/`, `audio/`, `_final.mp4`, `_clean.mp4`, `.srt` trên cloud storage (R2 miễn phí 10GB đầu và không tính phí egress bandwidth).
  - Xóa thư mục tạm local trên Worker ngay sau khi upload xong để tránh đầy ổ cứng.

### Phần D: Nơi Deploy (Hosting) đề xuất
- **Frontend:** Vercel (miễn phí).
- **Backend API + Worker + Redis:** Railway, Render, Fly.io, hoặc 1 VPS riêng (4 vCPU / 8GB RAM để FFmpeg chạy mượt `p-limit(3)`).
- **Storage:** Cloudflare R2.

---

## 4. Lộ trình triển khai theo 4 Giai đoạn

1. **Giai đoạn 1 — Chuẩn hóa Core thành Library *(Đã hoàn thành)*:**
   - Đã tách thành `src/pipeline.js` (`runEpisodePipeline` hỗ trợ `human_review: true/false`, `onProgress`) và `src/scriptReviewer.js`.
2. **Giai đoạn 2 — Backend NestJS Clean Architecture (`apps/api`) *(Đã hoàn thành bản lõi)*:**
   - Đã dựng `apps/api` với 4 tầng `domain / application / infrastructure / presentation`, `GeminiEvaluatorAdapter` (chấm điểm 100đ), `CoreEngineAdapter` (hỗ trợ BYOK), `JsonStoreRepository` và `apps/api/Dockerfile` (cài sẵn FFmpeg + font tiếng Việt).
   - Mở rộng thêm khi scale lớn: thay `JsonStoreRepository` bằng PostgreSQL/Prisma, thay `JobQueueService` in-memory bằng Redis + BullMQ và lưu file media lên Cloudflare R2.
3. **Giai đoạn 3 — Frontend Next.js (`apps/web`) *(Đã hoàn thành bản lõi)*:**
   - Đã dựng `apps/web` (Next.js 15 App Router + Tailwind v3) với đầy đủ: chọn Preset, Thư viện Kịch bản, Chấm điểm 100đ, Chuyển thể Truyện kể, công tắc `human_review`, Duyệt Storyboard (regen từng shot) và So sánh 2 bản video.
4. **Giai đoạn 4 — Deploy Production & Bảo mật:**
   - Deploy `apps/web` lên **Vercel** và `apps/api` (Docker) lên **Railway / Render / Fly.io / VPS**.
   - Bật Auth (Clerk / Supabase Auth), Rate-limit và Cron dọn file tạm.

---

## 5. Kiến trúc Mở Rộng Không Ảnh Hưởng Luồng Cũ (Zero-Regression Strategy)

Để sau khi đã deploy lên Web vẫn thoải mái thêm tính năng mới (như **lưu trữ & quản lý phiên bản kịch bản**, **thư viện nhân vật dùng chung**, **chợ preset style**, **xuất đa nền tảng**, **gắn watermark/intro/outro**) mà **không làm hỏng luồng chạy cũ hoặc CLI hiện tại**, cần áp dụng 5 nguyên tắc sau ngay từ đầu:

### 5.1. Tách Core Pipeline thành "Pure Engine" độc lập
- Toàn bộ thư mục `src/` (`director.js`, `tts.js`, `generator.js`, `editor.js`, `reviewer.js`) chỉ đóng vai trò **Engine xử lý thuần túy**: nhận vào 1 object `JobConfig` chuẩn + callback `onProgress`, xuất ra file local/buffer.
- Engine **không gọi trực tiếp Database, Auth hay HTTP Request của Web**.
- **Lợi ích:** CLI (`index.js`) và Web Worker dùng chung 1 lõi; mọi tính năng Web mới (lưu kịch bản, tag, tìm kiếm, chia sẻ) nằm ở tầng API/DB phía trên, không chạm vào luồng dựng video đang ổn định.

### 5.2. Mô hình Database tách lớp & Lưu phiên bản (Immutable Snapshots)
Khi thêm tính năng **lưu trữ kịch bản**, thiết kế bảng theo hướng tách biệt dữ liệu gốc và dữ liệu chạy job:
- `series`: Lưu `id`, `user_id`, `name`, `style_config` (JSONB), `character_bible` (JSONB).
- `scripts`: Lưu metadata kịch bản (`id`, `series_id`, `title`, `tags`, `status`, `created_at`).
- `script_versions`: Lưu từng phiên bản nội dung (`id`, `script_id`, `version_number`, `content`, `created_at`).
- `episodes` / `render_jobs`: Tham chiếu cố định tới `script_version_id` + snapshot `style_snapshot` + `characters_snapshot` tại thời điểm bấm chạy.
- **Lợi ích:** Nếu user mở kịch bản lên sửa lại nội dung cho bản nháp v2, các tập đã render hoặc đang chạy dở từ v1 vẫn không bị lỗi hay sai lệch dữ liệu.

### 5.3. Quy tắc Migration & API Versioning
- **Additive-only DB Migrations:** Chỉ **thêm bảng mới** hoặc **thêm cột mới** (nullable hoặc có giá trị mặc định); tuyệt đối không đổi tên/xóa cột đang được bản deploy cũ sử dụng.
- **API Versioning:** Mọi endpoint ban đầu đặt dưới `/api/v1/...`. Khi có luồng mới thay đổi cấu trúc request/response, tạo `/api/v2/...` song song để luồng cũ tiếp tục chạy bình thường.
- **Job Schema Versioning:** Mỗi job đẩy vào BullMQ luôn kèm `"schema_version": 1`. Khi deploy Worker mới, Worker vẫn đọc được các job `v1` đang nằm chờ trong Redis queue mà không bị crash.

### 5.4. Adapter Pattern cho Storage & AI Providers
Chuẩn hóa interface để cắm thêm dịch vụ mới không cần sửa luồng chính:
- **Storage Adapter:** `LocalStorageAdapter` (cho CLI/dev) và `R2StorageAdapter` (cho Web production) dùng chung hàm `saveFile()` / `getUrl()`.
- **Provider Registry:** `tts.js` (`edge`, `vbee`, sau này thêm `elevenlabs`, `fpt`) và `generator.js` (`cloudflare`, sau này thêm `fal`, `flux-pro`) đăng ký theo key — thêm provider mới chỉ là thêm 1 adapter file mới.

### 5.5. Feature Flags cho tính năng mới
- Bọc các chức năng mở rộng (ví dụ `ENABLE_SCRIPT_LIBRARY`, `ENABLE_AUTO_BGM_LIBRARY`, `ENABLE_WEBHOOK_EXPORT`) bằng biến môi trường / bảng cấu hình `feature_flags`.
- Khi deploy tính năng mới lên production, có thể bật thử cho 1 tài khoản admin kiểm tra trước rồi mới bật cho toàn bộ người dùng, hoặc tắt ngay lập tức nếu có sự cố mà không cần rollback cả hệ thống.

---

## 6. Hướng Dẫn Deploy Lên Vercel (Frontend) & Docker Cloud (Backend)

Mô hình triển khai chuẩn cho repo hiện tại:
- **Vercel:** Chạy `apps/web` (Next.js App Router).
- **Railway / Render / Fly.io / VPS:** Chạy `apps/api` (NestJS + FFmpeg Docker container từ `apps/api/Dockerfile`).

### Bước 1: Deploy Backend NestJS (`apps/api`) trước
1. Tạo service mới từ GitHub repo `tonthienthach/ai-video-series` trên **Railway** / **Render** / **Fly.io** (hoặc VPS Docker):
   - **Dockerfile Path:** `apps/api/Dockerfile`
   - **Docker Build Context:** `.` (thư mục gốc repo — để Dockerfile copy được cả `src/` của Core Engine lẫn `apps/api/`).
   - **Port:** `3001`
2. Khai báo **Environment Variables** cho Backend:
   - `PORT=3001`
   - *(Tùy chọn nếu không muốn bắt buộc user nhập BYOK)* `GEMINI_API_KEY`, `CF_ACCOUNT_ID`, `CF_API_TOKEN`, `TTS_PROVIDER=edge`.
3. Gắn **Persistent Volume** vào `/app/apps/api/data` và `/app/apps/api/workspace` (nếu chưa chuyển sang PostgreSQL + Cloudflare R2) để không mất dữ liệu khi redeploy.
4. Sau khi deploy xong, lấy domain HTTPS của Backend (ví dụ: `https://ai-video-api.up.railway.app`) và kiểm tra `GET /api/v1/health` trả về `{"ok":true}`.

### Bước 2: Deploy Frontend Next.js (`apps/web`) lên Vercel
1. Truy cập [vercel.com/new](https://vercel.com/new) và import repo `tonthienthach/ai-video-series`.
2. Trong phần **Configure Project**:
   - **Framework Preset:** `Next.js`
   - **Root Directory:** bấm Edit và chọn **`apps/web`** (rất quan trọng — Vercel sẽ chỉ build thư mục Next.js, không đụng `apps/api` hay CLI gốc).
   - **Build Command:** `npm run build` (mặc định)
   - **Output Directory:** `.next` (mặc định)
3. Trong phần **Environment Variables** trên Vercel, thêm:
   - `NEXT_PUBLIC_API_URL` = `https://ai-video-api.up.railway.app` *(không có dấu `/` ở cuối)*.
   - `apps/web/next.config.ts` đã cấu hình sẵn `rewrites()` để tự động chuyển `/api/*` và `/media/*` sang `NEXT_PUBLIC_API_URL`, tránh lỗi CORS.
4. Bấm **Deploy**.

### Bước 3: Lưu ý kỹ thuật khi chạy Production qua Vercel
- **Timeout của Vercel Proxy với SSE (`/api/v1/jobs/:id/events`):** Vercel Edge/Serverless proxy có thể đóng kết nối SSE nếu giữ mở quá 60–300 giây trong lúc FFmpeg đang render video dài. Nếu gặp tình trạng mất thanh tiến độ realtime, có thể cho `EventSource` kết nối thẳng tới `${process.env.NEXT_PUBLIC_API_URL}/api/v1/jobs/${id}/events` (NestJS đã bật `app.enableCors()` sẵn) hoặc fallback polling `GET /api/v1/jobs/:id` mỗi 3 giây.
- **Upload file BGM lớn:** Nếu upload file `.mp3` > 4.5MB qua Vercel rewrite, Vercel Hobby plan có giới hạn body size `4.5MB`. Để upload file lớn hơn, gửi request `POST /api/v1/episodes/run` thẳng tới domain Backend NestJS (`NEXT_PUBLIC_API_URL`).
- **Tối ưu bảo mật khi Public:** Khi mở cho nhiều người dùng, nên khuyến khích người dùng nhập key riêng qua nút **API Keys (BYOK)** trên thanh Header của Web UI để tránh cạn 10,000 Neurons/ngày của Cloudflare Workers AI.


