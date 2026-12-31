# Hướng dẫn triển khai & vận hành thử nghiệm Camera trực tiếp (WebRTC SFU)

> **Trạng thái mặc định: TẮT (`LIVE_CAMERA_ENABLED=false`).**
> Tài liệu này áp dụng cho nhánh thử nghiệm cô lập `feat/live-camera-proctoring`. **Không đưa lên website chính thức** trước khi nhà trường hoàn tất thủ tục dữ liệu cá nhân và kiểm thử thực tế đạt yêu cầu.

---

## 1. Phạm vi an toàn & nguyên tắc quyền riêng tư

Chức năng này bổ sung luồng **video camera trực tiếp (WebRTC qua máy chủ SFU tương thích LiveKit)** cho các đợt giao bài **mới** do giáo viên chủ động bật khi hệ thống đã sẵn sàng và được phê duyệt.

- **Không thu âm (`audio: false`)**, không xin quyền micro, chia sẻ màn hình hay vị trí.
- **Không lưu video**, không bật Egress/Recording, không chụp ảnh định kỳ.
- **Không nhận dạng khuôn mặt**, không dùng AI phán đoán gian lận.
- **Không tạo đường dẫn xem công khai**, không cho học sinh xem video của nhau (`canSubscribe: false`).
- **Giữ tách biệt** cơ chế 01 ảnh xác nhận đầu bài cũ (`requireCamera`): đợt cũ và lượt đang làm trước đó **không** bị tự chuyển sang truyền trực tiếp.
- **Quyền tối thiểu tại lớp truyền hình (SFU)**:
  - Vé học sinh: chỉ được phát `camera` trong đúng phòng đợt giao, không nhận luồng khác, không phát micro/màn hình/data, không ghi hình, không quản trị phòng.
  - Vé giáo viên phụ trách: chỉ được nhận video trong phạm vi đợt giao mình phụ trách, không phát, không quản trị, không ghi hình, không có chế độ xem lén (`hidden: false`).
  - Phụ huynh, học sinh khác, giáo viên ngoài phạm vi, hoặc quản trị viên không được phân công đều bị chặn cả ở API và lớp vé SFU.
- **Lưu ý thực tế về giới hạn**: Hệ thống không thể ngăn tuyệt đối người được quyền xem dùng điện thoại/thiết bị ngoài quay lại màn hình.
- **Lưu ý về ngăn vé cũ (LiveKit)**: LiveKit không lưu danh sách đen `jti` nội bộ; hệ thống bảo vệ theo nhiều lớp: TTL ngắn (mặc định 300 giây), gọi `RemoveParticipant` ngay khi kết thúc/khóa/miễn trừ, tăng `session_version` trong cơ sở dữ liệu và từ chối gia hạn `/token`, đồng thời webhook `participant_joined`/`track_published` tự động đuổi lại ngay nếu vé cũ cố kết nối lại.

---

## 2. Điều kiện hạ tầng cần chuẩn bị

Trên máy hiện tại khi soạn mã nguồn chưa có `node`, `npm`, `bun`, `docker` và `livekit-server`. Để chạy bản thử nghiệm cục bộ hoặc môi trường staging cô lập:

1. **Cài đặt môi trường build** trên máy phát triển / CI / Vercel Preview:
   - Node.js `>= 22.12.0` (hoặc `bun` theo `vercel.json`).
   - Chạy cài đặt gói mới đã thêm vào `package.json`: `livekit-client` (`npm install` hoặc `bun install`).
   - Kiểm tra kiểu & build: `npm run lint` và `npm run build`.
2. **Triển khai máy chủ SFU (LiveKit hoặc dịch vụ tương thích đã được nhà trường duyệt)**:
   - Không tự gửi dữ liệu học sinh ra dịch vụ tính phí hoặc bên thứ ba chưa được duyệt.
   - Tùy chọn A (tự host nội bộ / VPS trong nước): dùng tệp mẫu [`livekit.yaml.example`](./livekit.yaml.example) và [`docker-compose.livekit.example.yml`](./docker-compose.livekit.example.yml).
   - Tùy chọn B (máy chủ thử nghiệm có TLS): cấu hình domain riêng `wss://...` có chứng chỉ TLS hợp lệ và cấu hình TURN (ví dụ `coturn` hoặc TURN tích hợp của LiveKit) để học sinh dùng mạng trường/4G bị chặn UDP vẫn kết nối được.
   - **Bắt buộc không bật `egress` / ghi hình.**
3. **Cấu hình biến môi trường máy chủ** (tham khảo `.env.example`, tuyệt đối không commit bí mật và không gắn tiền tố `VITE_`):
   - `LIVE_CAMERA_ENABLED=true` (chỉ bật trên bản thử cô lập sau khi sẵn sàng)
   - `LIVE_CAMERA_SCHOOL_APPROVED=true` (chỉ bật sau khi nhà trường hoàn tất thông báo/căn cứ xử lý/phê duyệt)
   - `LIVE_CAMERA_POLICY_VERSION=2026-duc-hoa-v1`
   - `LIVE_CAMERA_SFU_URL=wss://<ten-mien-livekit>` (hoặc `ws://127.0.0.1:7880` nếu thử cục bộ kèm `LIVE_CAMERA_ALLOW_HTTP_LOCALHOST=true`)
   - `LIVE_CAMERA_API_KEY=<khoa>`
   - `LIVE_CAMERA_API_SECRET=<bi-mat-ngau-nhien-toi-thieu-32-ky-tu>`
   - `LIVE_CAMERA_TURN_CONFIGURED=true` (khi đã triển khai TURN)
   - `LIVE_CAMERA_LOG_RETENTION_DAYS=30`
   - `LIVE_CAMERA_TOKEN_TTL_SECONDS=300`
   - `LIVE_CAMERA_STALE_SIGNAL_SECONDS=45`
   - `LIVE_CAMERA_ALLOWED_TEACHERS=` (tùy chọn: danh sách username hoặc `owner_admin,staff_<id>` phân tách dấu phẩy; để trống = mọi giáo viên có quyền Giao bài trong không gian riêng)
   - `DATABASE_URL` (khuyến nghị Neon Postgres để tạo 4 bảng riêng: `app_live_camera_rooms`, `app_live_camera_sessions`, `app_live_camera_logs`, `app_live_camera_webhook_events`, tránh ghi đè đồng thời khi 40–45 học sinh gửi trạng thái cùng lúc).
4. **Cấu hình Webhook**: trỏ `webhook.urls` trong `livekit.yaml` về `https://<domain-backend-thu>/api/live-camera/webhook` với cùng `api_key`/`api_secret`. Endpoint dùng `express.raw` xác minh chữ ký JWT HS256 + `sha256` thân gói tin, chống trùng theo `event.id` và bỏ qua sự kiện cũ đến muộn theo `createdAt`.

---

## 3. Lưu ý chi phí & băng thông (chưa đo thực tế)

Chưa có báo giá hợp đồng hay số đo tải thực tế trong môi trường trường học. Công thức ước tính để nhà trường tham khảo khi làm việc với nhà cung cấp:

- **Số phút video phát (publisher minutes)** ≈ `số HS × thời lượng (phút)` (ví dụ: 45 HS × 45 phút = **2.025 phút phát** mỗi tiết kiểm tra).
- **Số phút video nhận (subscriber minutes)** ≈ `số ô giáo viên đang mở × thời lượng giáo viên xem` (nhờ `autoSubscribe: false` và phân trang 4/9/16 ô, giáo viên chỉ nhận tối đa **16 luồng cùng lúc** dù lớp có 45 HS; ví dụ 9 ô × 45 phút = **405 phút nhận**).
- **Lưu lượng ước tính (chưa đo)**: ở mức giới hạn mã hóa phía client `~320 kbps` (simulcast, lớp thấp hơn cho lưới thumbnail), 45 HS phát liên tục tiêu tốn khoảng `~14,4 Mbps` đi vào SFU (khoảng `~6,5 GB` / tiết 45 phút chiều lên); chiều xuống tới máy giáo viên ở lưới 9 ô lớp LOW ước tính nhỏ hơn nhiều (cần đo thực tế trên thiết bị và mạng trường).
- Nếu tự host LiveKit trên VPS, chi phí là tiền thuê máy chủ/băng thông/TURN; nếu dùng dịch vụ đám mây, cần lấy bảng giá chính thức theo phút/GB/TURN tại thời điểm ký duyệt.

---

## 4. Hướng dẫn sử dụng dành cho Giáo viên

### Bật camera trực tiếp khi giao bài mới
1. Vào **Giao bài → Giao bài mới**.
2. Trong mục **“Yêu cầu mở camera và truyền hình trực tiếp cho giáo viên suốt bài kiểm tra”**:
   - Nếu máy chủ **chưa sẵn sàng**, ô này sẽ bị khóa kèm **nguyên nhân cụ thể và hướng xử lý** (các bài thường vẫn giao bình thường).
   - Khi máy chủ **đã sẵn sàng**, tích chọn ô này. Giáo viên sẽ thấy rõ: người được xem (chỉ tên giáo viên phụ trách đã xác minh), thời điểm truyền, thời hạn xóa nhật ký sự kiện, không thu âm/lưu video.
   - Tùy chọn: tích thêm nếu muốn **kèm lưu riêng 01 ảnh xác nhận đầu bài** (cơ chế ảnh cũ). Mặc định tắt để không lưu thêm ảnh nếu không cần.
   - Nếu giao nhiều lớp, có thể chọn **một phòng chung** hoặc **tách phòng riêng theo từng lớp**.
3. Học sinh sẽ thấy thông báo rõ ràng trên thẻ bài và trước khi làm bài (tên giáo viên phụ trách, phạm vi, không thu âm, không lưu video).

### Học sinh sẽ thấy gì?
1. Trước khi mở camera: thông báo quyền riêng tư và **ô xác nhận đồng ý riêng** (tách biệt với hộp thoại cấp quyền camera của trình duyệt), cùng nút **Quay lại** và **Cần hỗ trợ**.
2. Bước kiểm tra thiết bị: nhãn **“Chỉ xem trước trên máy — chưa truyền cho giáo viên”**. Chưa tính giờ, chưa trừ lượt.
3. Khi xác nhận bắt đầu và máy chủ duyệt lượt làm: cùng luồng camera đó phát trực tiếp sang SFU (không tạo lại camera khi đổi câu, cuộn trang, tự lưu hay mở bàn phím toán).
4. Trong bài làm: khung camera nhỏ không che đề bài, phân biệt rõ:
   - `Chỉ xem trước trên máy`
   - `Đang truyền camera cho giáo viên` (lưu ý không đồng nhất với việc thầy cô đang mở xem)
   - `Đang kết nối lại`
   - `Tín hiệu bị gián đoạn` (khi camera thật mất hình / thu hồi quyền)
   - `Lỗi dịch vụ truyền hình` (bài làm **không bị khóa**, vẫn tự lưu bình thường, có nút thử kết nối lại)
   - `Đã dừng truyền` (khi nộp/kết thúc/đăng xuất)

### Vào xem trực tiếp & dừng xem
1. Vào **Giao bài → Tiến độ** của đúng đợt có bật camera trực tiếp.
2. Bấm **Xem camera trực tiếp** (nút chỉ xuất hiện cho đợt có truyền hình và đúng giáo viên phụ trách). Trình duyệt giáo viên **không** xin camera hay micro.
3. Dùng các bộ lọc **Tất cả / Đang truyền / Đang kết nối / Gián đoạn / Chưa vào / Đã nộp** (và *Chưa xác định / Miễn trừ* nếu có), tìm theo tên/mã, lọc theo lớp, chọn **4 / 9 / 16 ô mỗi trang** (điện thoại tự xếp 1–2 cột).
4. Bấm một ô để phóng to (chỉ ưu tiên chất lượng cao cho ô phóng to), chuyển **Trước / Sau** và **Về lưới** mà không mất bộ lọc.
5. Bấm **Nhật ký** để xem các mốc sự kiện tối thiểu (không có ảnh/video/token).
6. Bấm **Dừng xem**: chỉ ngắt kết nối phía giáo viên — **không đóng đợt giao** và **không nộp bài thay học sinh**.

### Xử lý lỗi thường gặp
- **Học sinh không mở được camera / bị từ chối quyền**: hướng dẫn mở qua `HTTPS`, đóng Zoom/Zalo/Teams, bật lại quyền Camera ở biểu tượng ổ khóa, hoặc vào **Tiến độ → Miễn trừ** để áp dụng phương án thay thế đã duyệt. Không tự kết luận gian lận.
- **Lỗi dịch vụ SFU / mạng yếu**: học sinh vẫn làm bài và nộp bài bình thường; kiểm tra biến `LIVE_CAMERA_SFU_URL`, chứng chỉ `wss://`, firewall UDP/TURN và log máy chủ LiveKit.
- **Ô hiển thị “Gián đoạn” dù HS đang làm**: kiểm tra giờ nhận tín hiệu cuối, mạng học sinh/mạng trường hoặc xem liệu trình duyệt đã bị đóng đột ngột.

---

## 5. Kịch bản kiểm thử bắt buộc trước khi phê duyệt

Dùng **tài khoản giả định và video thử** (không dùng hình ảnh học sinh thật):
- 1 giáo viên phụ trách, 1 giáo viên khác, 2 học sinh cùng đợt, 1 học sinh khác lớp, 1 phụ huynh.
- Kiểm tra trên nhiều phiên trình duyệt độc lập (và 2 thiết bị thật nếu có):
  1. Hình chuyển động thật truyền từ học sinh sang giáo viên (chứng minh không dùng ảnh tĩnh).
  2. Bài không yêu cầu camera, bài ảnh xác nhận cũ (`requireCamera`), trước giờ, trong giờ, sau hạn.
  3. Nộp sớm, tự nộp khi hết giờ, hết giờ khi đang mất mạng, mất & cấp lại camera, thu hồi quyền thiết bị, mạng yếu, tắt thử SFU (bài làm không khóa/không mất).
  4. Tải lại trang giữa lượt (xác thực lại, không chụp lại ảnh, không tạo lượt mới, không cộng giờ), đổi câu/bàn phím toán (không tạo lại camera).
  5. Giáo viên đóng cửa sổ xem (HS vẫn làm), học sinh đăng xuất (cắt camera ngay), học sinh nộp bài (ô biến mất ngay cả khi phóng to).
  6. Học sinh không xem được nhau; giáo viên khác/phụ huynh/học sinh khác lớp bị `403` cả trên API và SFU token/room.
  7. Không có track âm thanh, không có tệp video lưu, không có ảnh chụp phát sinh khi tắt tùy chọn ảnh đầu bài.
  8. Thử tải 40–45 nguồn video giả lập (ghi lại quy mô thực tế đã đo, độ trễ, tải mạng, số ô hiển thị, tình huống mất hình & khôi phục).
  9. Kiểm thử hồi quy: tạo/nạp đề Word/PDF/AI, công thức, hình, đáp án, chấm điểm, toàn màn hình, chuyển tab, lịch sử, điểm, mật khẩu và cách ly dữ liệu giáo viên.

---

## 6. Cách tắt khẩn cấp & hoàn nguyên

### Tắt tính năng ngay lập tức (không cần sửa mã)
Đặt biến môi trường máy chủ:
```env
LIVE_CAMERA_ENABLED=false
```
và khởi động lại / redeploy backend. Mọi đợt giao thường và ảnh xác nhận cũ vẫn hoạt động bình thường; các yêu cầu tạo đợt live mới hoặc cấp vé live sẽ bị từ chối rõ ràng và không khóa bài đang thi.

### Hoàn nguyên mã nguồn
Trước khi chỉnh sửa đã tạo mốc khôi phục Git:
- Tag gốc: `backup/pre-live-camera-20261231` (trên nhánh `main` tại commit `3d19f09`).
- Nhánh thử nghiệm cô lập: `feat/live-camera-proctoring`.

Để quay về đúng bản gốc:
```bash
git checkout main
```
(Nếu muốn xóa hẳn thay đổi trên nhánh thử nghiệm thì xem lại `git diff main..feat/live-camera-proctoring` trước khi quyết định.)
