# VŨ TRỤ TRO TÀN (ASHES OF THE UNIVERSE) — MÙA 1: DANH SÁCH TẬP

- **Thư mục kịch bản:** `kich_ban/vu-tru-tro-tan/`
- **Thư mục xuất bản:** `output/vu-tru-tro-tan/`
- **Style dùng chung:** `config/styles/vu-tru-tro-tan.json` (`16:9`, 3D Sci-Fi Military Space Opera)
- **Characters dùng chung:** `config/characters/vu-tru-tro-tan.json` (6 nhân vật + `strict_character_lock: true`)

---

## Tiến độ Mùa 1 – Cuộc Chiến Cuối Cùng Của Nhân Loại

| Tập | Tên tập | File kịch bản | Trạng thái | Thành phẩm |
|---|---|---|---|---|
| **Tập 1** | Tín Hiệu Cuối Cùng | `kich_ban/vu-tru-tro-tan/tap_01.md` | ✅ Hoàn thành | `output/vu-tru-tro-tan/tap_01/tap_01_final.mp4` |
| **Tập 2** | Hành Tinh Không Còn Bình Minh | `kich_ban/vu-tru-tro-tan/tap_02.md` | ⏳ Chờ sản xuất | — |
| **Tập 3** | Bóng Ma Trong Hạm Đội | `kich_ban/vu-tru-tro-tan/tap_03.md` | ⏳ Chờ sản xuất | — |
| **Tập 4** | Kẻ Phản Bội | `kich_ban/vu-tru-tro-tan/tap_04.md` | ⏳ Chờ sản xuất | — |
| **Tập 5** | Trận Chiến Sao Đỏ | `kich_ban/vu-tru-tro-tan/tap_05.md` | ⏳ Chờ sản xuất | — |
| **Tập 6** | Bí Mật Của Người Kiến Tạo | `kich_ban/vu-tru-tro-tan/tap_06.md` | ⏳ Chờ sản xuất | — |
| **Tập 7** | Sự Thật Bị Chôn Vùi | `kich_ban/vu-tru-tro-tan/tap_07.md` | ⏳ Chờ sản xuất | — |
| **Tập 8** | Bình Minh Cuối Cùng | `kich_ban/vu-tru-tro-tan/tap_08.md` | ⏳ Chờ sản xuất | — |

---

## Quy trình sản xuất các tập tiếp theo (Tập 2 – Tập 8)

1. Tạo file kịch bản mới trong thư mục `kich_ban/vu-tru-tro-tan/` (ví dụ `tap_02.md`).
2. Chạy lần lượt 2 lệnh (hệ thống tự động nạp `config/styles/vu-tru-tro-tan.json` và `config/characters/vu-tru-tro-tan.json` để giữ đồng nhất 100% tạo hình & giọng đọc):
   ```bash
   node index.js --script kich_ban/vu-tru-tro-tan/tap_02.md --stage prepare
   node index.js --script kich_ban/vu-tru-tro-tan/tap_02.md --stage render
   ```
3. Video xuất bản sẽ tự động lưu tại `output/vu-tru-tro-tan/tap_02/tap_02_final.mp4`.
