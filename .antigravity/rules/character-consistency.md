---
description: Quy tắc bắt buộc chống lệch tạo hình và giọng đọc nhân vật giữa các tập (Character Consistency Rules)
---

# Quy Tắc Chống Lệch Nhân Vật (Anti-Drift Rules)

1. **Không tự chế mô tả nhân vật:** Khi phân cảnh hoặc sinh ảnh cho bất kỳ tập nào thuộc series *Vũ Trụ Tro Tàn*, tuyệt đối không tự bịa ngoại hình, màu tóc, màu mắt, vết sẹo/nốt ruồi hay trang phục. Phải dùng đúng `visual_lock` trong `config/characters/vu-tru-tro-tan-kich-ban.json` và `docs/characters/ashes_of_the_universe.md`.
2. **Khóa đặc điểm nhận dạng (Identity Anchors):**
   - **Aria Voss:** Nữ 29 tuổi, tóc nâu đậm ngắn ngang gáy, mắt xanh xám lạnh, **sẹo nhỏ trên lông mày trái**, quân phục hải quân xanh đậm viền bạc, phù hiệu Đại tá hai vai.
   - **Kael Ren:** Nam 22 tuổi, tóc nâu đậm hơi rối rẽ mái lệch, mắt nâu hổ phách, **nốt ruồi nhỏ bên má phải**, bộ đồ bay xám than & xanh đậm có giáp vai/ngực/cẳng tay.
   - **Marcus Hale:** Nam 61 tuổi, tóc bạc chải ngược, râu bạc cắt gọn, mắt xanh nhạt, **sẹo mờ bên thái dương phải**, áo khoác dài Đô đốc xanh đêm.
   - **The Observer (Kẻ Quan Sát):** Thực thể cao 215cm, đầu trọc nhẵn, **giáp cơ sinh học đen liền mạch**, **mạch năng lượng đỏ thẫm mảnh dưới giáp**, **đôi mắt tím nhạt phát sáng**, không lộ miệng người.
   - **Elias Ward:** Nam 48 tuổi, mặt vuông, tóc đen cắt quân đội điểm bạc hai bên thái dương, **sẹo nhỏ dưới cằm**, quân phục xám than trạm Outpost-17, tai nghe liên lạc.
   - **Noah Chen:** Nam 26 tuổi, dáng mảnh, tóc đen vuốt nhẹ phần mái, **nốt ruồi nhỏ dưới mắt trái**, **kính AR trong suốt phản chiếu HUD xanh lam nhạt**, đồng phục kỹ thuật xám xanh, thiết bị đeo cổ tay.
3. **Cấm thay đổi trang phục ngẫu nhiên:** Chỉ đổi trang phục khi kịch bản ghi rõ (ví dụ: Kael Ren đội mũ bay có kính HUD khi lái tiêm kích).
4. **Cấm lệch phong cách 3D Sci-Fi:** Luôn giữ định hướng 3D animated Sci-Fi điện ảnh; cấm anime, manga, 2D cartoon, hoặc hiệu ứng neon cyberpunk quá mức.
5. **Phân tách giọng đọc (Voice Lock):** Mỗi nhân vật giữ nguyên cặp `voice_code` + `rate` + `pitch` đã cấu hình để phân biệt rõ ràng giữa các nhân vật trong mọi tập.
