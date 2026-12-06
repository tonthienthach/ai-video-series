# AI Video Series — Script-to-Video CLI (Miễn phí 100%, Tối ưu tiếng Việt)

CLI Node.js (ESM) tự động hóa quy trình sản xuất series video bằng AI hoàn toàn miễn phí:
1. **Director (`gemini-3.5-flash-lite`)**: Phân cảnh kịch bản tiếng Việt thành `storyboard.json` với Structured Output (bao gồm hiệu ứng camera `zoom_in`, `zoom_out`, `pan_left`, `pan_right`).
2. **TTS (`edge` / `vbee`)**: Tạo giọng đọc tiếng Việt tự nhiên (mặc định dùng Microsoft Edge TTS miễn phí, hỗ trợ giọng riêng theo từng nhân vật trong `config/characters.json`).
3. **Generator (Cloudflare Workers AI)**: Tạo ảnh tĩnh miễn phí với `@cf/black-forest-labs/flux-1-schnell` (10,000 Neurons/ngày miễn phí, không cần thẻ tín dụng), hỗ trợ tỷ lệ `9:16` / `16:9` và retry tự động.
4. **Editor (`fluent-ffmpeg` + `ffmpeg-static`)**: Tạo chuyển động Ken Burns (`zoompan` + upscale chống rung) khớp chính xác độ dài audio (+0.3s đệm), trộn nhạc nền từ `assets/bgm/` (nếu có) và nối thành `<tên_tập>_final.mp4`.

---

## 1. Cài đặt (Chỉ cần `GEMINI_API_KEY`)

```bash
npm install
cp .env.example .env
```

Mở `.env` và điền:
- **`GEMINI_API_KEY`**: Lấy miễn phí từ Google AI Studio (dùng phân cảnh kịch bản).
- **`CF_ACCOUNT_ID`** & **`CF_API_TOKEN`**: Lấy miễn phí tại [dash.cloudflare.com](https://dash.cloudflare.com/) (vào **Workers & Pages / Workers AI** để lấy Account ID và tạo API Token có quyền **Workers AI Read/Edit**).

Các phần tạo giọng đọc (`edge`) và dựng chuyển động video (`FFmpeg`) chạy **miễn phí 100%** không cần thêm API key.

---

## 2. Các lệnh sử dụng

### Chế độ Tự động một mạch (`auto` — Input → Output không hỏi lại)
Phù hợp khi chạy tự động hoặc tích hợp Web (`human_review: false` trong style config):
```bash
node index.js --script scripts/tap_01.txt
```
*(Tự động chuyển thể Truyện kể → tạo giọng đọc & ảnh → dựng Ken Burns → burn hardsub → xuất thêm bản Clean Cinema + báo cáo so sánh.)*

Nếu muốn bật tạm dừng duyệt ảnh/audio trước khi render:
```bash
node index.js --script scripts/tap_01.txt --human-review
```

### Giai đoạn 1 — Chuẩn bị & Duyệt ảnh (`prepare`)
Phân cảnh kịch bản, tạo song song giọng đọc `.mp3` và ảnh tĩnh `.png` (có cơ chế **resume**: file nào đã tồn tại sẽ tự động bỏ qua):

```bash
node index.js --script scripts/tap_01.txt --stage prepare
```

Kết quả nằm trong `output/tap_01/`:
- `storyboard.json`
- `audio/scene_001.mp3`, ...
- `images/scene_001.png`, ...

### Tạo lại cảnh bị lỗi (`regen`)
Chỉ tạo lại ảnh hoặc giọng đọc của một cảnh cụ thể (ví dụ `scene_id = 2`):

```bash
# Tạo lại ảnh cảnh 2
node index.js --script scripts/tap_01.txt --regen-image 2

# Tạo lại giọng đọc cảnh 2
node index.js --script scripts/tap_01.txt --regen-audio 2
```

### Giai đoạn 2 — Tạo chuyển động & Xuất bản (`render`)
Tạo video Ken Burns từ ảnh tĩnh + ghép audio thành `merged/scene_XXX.mp4` (có resume), sau đó nối toàn bộ thành video hoàn chỉnh:

```bash
node index.js --script scripts/tap_01.txt --stage render
```

File xuất bản cuối cùng: `output/tap_01/tap_01_final.mp4` (kèm bản đối chiếu không chữ `tap_01_clean.mp4` và báo cáo đánh giá `tap_01_comparison_report.md`).

### So sánh & Đánh giá chất lượng riêng (`compare`)
```bash
node index.js --script scripts/tap_01.txt --stage compare
```

---

## 3. Chuyển đổi giữa Edge TTS (miễn phí) và Vbee TTS (sản xuất)

### Dùng Edge TTS (mặc định, miễn phí)
Trong `.env`:
```env
TTS_PROVIDER=edge
EDGE_VOICE=vi-VN-HoaiMyNeural
EDGE_RATE=+0%
EDGE_PITCH=+0Hz
```
> Giọng nam phổ biến: `vi-VN-NamMinhNeural`.

### Chuyển sang Vbee TTS (chất lượng phòng thu)
Trong `.env`:
```env
TTS_PROVIDER=vbee
VBEE_API_TOKEN=your_vbee_api_token
VBEE_APP_ID=your_vbee_app_id
VBEE_VOICE_CODE=hn_female_ngochuyen_full_48k-fhg
VBEE_SPEED_RATE=1.0
```

Bạn cũng có thể cấu hình giọng riêng cho từng nhân vật trong `config/characters.json` qua trường `voice_code` (Edge) và `vbee_voice_code` (Vbee).
