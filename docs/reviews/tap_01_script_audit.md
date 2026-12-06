# ĐÁNH GIÁ KỊCH BẢN TẬP 1 (`tap_01.md`) — CHUYỂN THỂ SANG DẠNG TRUYỆN KỂ

## 1. Chẩn đoán vấn đề hiện tại
Khi chạy `tap_01.md` qua `director.js`, kịch bản gốc được viết theo cấu trúc **phim hoạt hình / live-action đóng thật** (thoại đối đáp liên tục từng câu 2–4 chữ + ghi chú âm thanh/nhạc rời). Điều này dẫn đến **4 vấn đề lớn** khi dựng bằng **ảnh tĩnh + Ken Burns + TTS**:

1. **Shot quá ngắn, chuyển cảnh bị giật (nhiều shot chỉ 2.1s–2.9s):**
   - Trong `storyboard.json` (83 shots), có hơn **20 shots** chỉ dài 2–3 giây do cắt theo từng câu thoại ngắn như:
     - *"Nguồn phát?"* (`2.17s`)
     - *"Rõ."* (`2.17s`)
     - *"Chúng không né tránh!"* (`2.17s`)
     - *"Tất cả tàu! Rút lui ngay!"* (`3.80s`)
   - Với video người thật/3D có lip-sync, cắt nhanh 2s là bình thường; nhưng với **truyện kể ảnh tĩnh Ken Burns**, chuyển ảnh mỗi 2 giây khiến người xem chưa kịp nhìn chi tiết bức ảnh đã bị nhảy sang cảnh khác, gây rối mắt và đứt mạch cảm xúc.
2. **Thiếu lời dẫn nối tâm lý & không khí (Narrative Glue):**
   - Kịch bản gốc để nhân vật tự bộc lộ qua biểu cảm/im lặng (*"Aria im lặng vài giây"*, *"Sĩ quan không trả lời"*). Trên ảnh tĩnh không có diễn xuất vi mô, nếu không có giọng người kể chuyện (`Narrator`) dẫn dắt nội tâm, người xem sẽ thấy khoảng hụt.
3. **Cảnh chiến đấu hành động nhanh khó truyền tải bằng ảnh tĩnh liên tiếp:**
   - Các đoạn đấu súng laser/né đạn liên tục cần được chuyển sang góc nhìn **kể chuyện sử thi (epic narration)**: mô tả quy mô, thế trận, cảm giác choáng ngợp và hệ quả, thay vì mô tả từng cú bắn rời rạc.
4. **Mục `### Âm thanh và nhạc` trong kịch bản gốc bị bỏ phí:**
   - Pipeline hiện tại chỉ đọc lời thoại + hành động, chưa khai thác các chỉ dẫn chuyển nhạc/khoảng lặng (có thể chuyển hóa thành nhịp ngắt câu `...` trong lời kể).

---

## 2. Nguyên tắc chuyển thể sang Kịch Bản Truyện Kể (Storytelling Format)

Để đạt chất lượng **tốt nhất cho thể loại Truyện kể 3D Sci-Fi**, cần chuyển kịch bản theo **4 quy tắc vàng**:

| Tiêu chí | Kịch bản phim diễn thật (Cũ) | Kịch bản Truyện kể (Mới) |
|---|---|---|
| **Độ dài mỗi shot** | 2–5 giây (83 shots/tập) | **10–18 giây** (~35–45 shots/tập 8–10 phút) |
| **Tỷ lệ Narrator vs Thoại** | ~35% Narrator / 65% Thoại rời | **~70% Narrator dẫn chuyện / 30% Thoại đắt giá** |
| **Cách xử lý thoại ngắn** | Tách 1 câu 2 chữ thành 1 shot riêng | **Gộp vào mạch kể** (vd: *"Chỉ huy Ward lập tức hạ lệnh ngắt toàn bộ kết nối..."*) hoặc chỉ giữ nguyên thoại khi thật sự kịch tính |
| **Mỗi shot = 1 Bức tranh hoàn chỉnh** | Shot-reverse-shot qua lại 2 khuôn mặt | Mỗi đoạn văn là **1 khung cảnh giàu thị giác** (bối cảnh + nhân vật + ánh sáng + tâm trạng) |

---

## 3. Ví dụ chuyển thể trực tiếp từ `Cảnh 1` của `tap_01.md`

### Bản gốc (Dạng phim diễn thật — bị vụn thành 7–8 shots ngắn):
> **NHÂN VIÊN RADAR:** “Thưa chỉ huy, chúng tôi vừa nhận được một tín hiệu từ vùng không gian chưa được lập bản đồ.”  
> **CHỈ HUY TRẠM:** “Nguồn phát?”  
> **NHÂN VIÊN RADAR:** “Không xác định. Nhưng tín hiệu đang lặp lại.”

### Bản chuyển thể (Dạng Truyện kể — 2 shots mượt mà, giàu điện ảnh):
> **Shot A (Narrator — ~14s):** Năm 2847, giữa vùng băng giá cô độc ở rìa thiên hà, trạm quan sát Outpost-17 vẫn vận hành trong tĩnh lặng. Bên trong phòng điều khiển mờ tối, thiếu úy Noah Chen khựng lại trước màn hình radar khi một dải sóng lạ bất ngờ xuyên qua lớp nhiễu vũ trụ, lặp đi lặp lại như một nhịp tim cổ xưa.
>
> **Shot B (Noah Chen / Elias Ward — ~12s):** Giọng Noah hơi run lên khi báo cáo với chỉ huy Elias Ward về tín hiệu vô danh ấy. Ngay khoảnh khắc Ward tiến lại gần bảng điều khiển để truy tìm nguồn phát, toàn bộ hệ thống đèn và màn hình trong trạm đột ngột tắt phụt vào bóng tối.
