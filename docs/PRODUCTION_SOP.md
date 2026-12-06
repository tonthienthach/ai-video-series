# QUY TRÌNH VẬN HÀNH CHUẨN — AI VIDEO SERIES (TRUYỆN KỂ)

Quy trình khép kín 5 bước giúp đảm bảo **nội dung hay, nhịp kể mượt, đồng nhất tạo hình nhân vật và chất lượng video đầu ra cao nhất** cho mọi tập mới.

```
[1. Kịch bản thô] ──► [2. Agent: script-reviewer] ──► [3. Stage: prepare]
                                                            │
[5. Agent: video-qa-critic] ◄── [4. Stage: render + compare] ◄── (Duyệt ảnh/audio)
        │
        ├── PASS ──────────► Chốt xuất bản (_clean.mp4 + .srt hoặc _final.mp4)
        └── REVISE ────────► Chạy --regen-image / --regen-audio hoặc sửa kịch bản
```

---

## Bước 1: Chuẩn bị Kịch bản & Cấu hình Series
- Đặt kịch bản mới vào `kich_ban/<ten-series>/tap_XX.md`.
- Đảm bảo series đã có sẵn:
  - Style config: `config/styles/<ten-series>.json`
  - Character Bible config: `config/characters/<ten-series>.json`
  - Nhạc nền (tùy chọn): 1 file `.mp3` trong `assets/bgm/`

## Bước 2: Xét duyệt & Chuyển thể Kịch bản (`script-reviewer`)
- **Skill phụ trách:** `.agents/skills/script-reviewer/SKILL.md`
- **Câu lệnh gọi Agent:** *"Hãy dùng script-reviewer để xét duyệt và chuyển thể kịch bản `kich_ban/<ten-series>/tap_XX.md` sang dạng truyện kể."*
- **Đầu ra:**
  - Chấm điểm kịch bản (thang 100) theo 5 tiêu chí (Nhịp độ shot, Văn phong truyện kể, Tính khả thi ảnh tĩnh, Khớp nhân vật, Tối ưu TTS).
  - Chuyển thể các đoạn thoại vụn 2–3 chữ thành mạch truyện kể 10–18 giây/shot (~35–50 shots cho tập 8–10 phút).

## Bước 3: Phân cảnh & Tạo nguyên liệu (`prepare`)
```bash
node index.js --script kich_ban/<ten-series>/tap_XX.md --stage prepare
```
- Tạo `storyboard.json`, giọng đọc `.mp3` (Edge/Vbee) và ảnh tĩnh `.png` (Cloudflare Workers AI) với `strict_character_lock: true`.
- Nếu có cảnh nào chưa ưng ý, tạo lại riêng cảnh đó:
  ```bash
  node index.js --script kich_ban/<ten-series>/tap_XX.md --regen-image <scene_id>
  node index.js --script kich_ban/<ten-series>/tap_XX.md --regen-audio <scene_id>
  ```

## Bước 4: Dựng chuyển động & Xuất 2 bản đối chiếu (`render`)
```bash
node index.js --script kich_ban/<ten-series>/tap_XX.md --stage render
```
- Xuất đồng thời:
  - `<tap>_final.mp4` (Hardsub tiếng Việt burn cứng)
  - `<tap>_clean.mp4` (Clean Cinema không chữ)
  - `<tap>.srt` (Phụ đề rời)
  - `<tap>_comparison_report.md` (Bảng so sánh thông số kỹ thuật)

## Bước 5: Chấm điểm & Nghiệm thu Đầu ra (`video-qa-critic`)
- **Skill phụ trách:** `.agents/skills/video-qa-critic/SKILL.md`
- **Câu lệnh gọi Agent:** *"Hãy dùng video-qa-critic để chấm điểm và nghiệm thu tập `tap_XX`."*
- **Đầu ra:**
  - Kiểm tra `storyboard.json`, `.srt`, `_comparison_report.md` và soi trực tiếp ảnh mẫu trong `images/`.
  - Chấm điểm theo Rubric 100 điểm và trả kết quả `PASS`, `MINOR REVISE` (kèm lệnh `--regen-image` / `--regen-audio` chính xác theo từng `scene_id`), hoặc `MAJOR REVISE`.
  - Cập nhật trạng thái tập vào `docs/series/<ten-series>-episodes.md`.
