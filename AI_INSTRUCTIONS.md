# Các quy tắc phát triển và vận hành dự án (AI Instructions)

Tài liệu này ghi lại các quy tắc đã được thống nhất để AI hoặc các nhà phát triển sau này tuân thủ khi chỉnh sửa dự án.
Tôi đang triển khai ứng dụng từ github qua vercel, hãy kiểm tra giúp tôi các file vercel.json, index.html có tham chiếu đúng chưa và hướng dẫn tôi setup api key gemini để người dùng tự nhập API key của họ để chạy app

## 1. Cấu hình Model AI & Cơ chế Fallback
- **Model mặc định**: `gemini-3-pro-preview`
- **Model dự phòng**: Tự động chuyển đổi nếu model hiện tại gặp lỗi/quá tải:
  1. `gemini-3-flash-preview`
  2. `gemini-3-pro-preview`
  3. `gemini-2.5-flash`
- **Cơ chế Retry**:
  - Nếu một bước xử lý (Step 1, 2, hoặc 3) gặp lỗi API, hệ thống **tự động** thử lại ngay lập tức với model tiếp theo trong danh sách.
  - Vẫn giữ nguyên kết quả của các bước trước đó, chỉ retry bước đang lỗi.

## 2. Quản lý API Key
- **Cơ chế**:
  - Người dùng nhập API key vào Modal hoặc qua nút Settings trên Header.
  - Lưu vào `localStorage` của trình duyệt.
  - Ưu tiên sử dụng key từ `localStorage`.
- **Giao diện**:
  - **Thiết lập Model & API Key**: Cần hiển thị như hình mẫu.
    - Hiển thị danh sách chọn Model AI (dạng thẻ/Cards).
    - Thứ tự hiển thị: `gemini-3-flash-preview` (Default), `gemini-3-pro-preview`, `gemini-2.5-flash`.
  - Nút **Settings (API Key)** kèm dòng chữ màu đỏ "Lấy API key để sử dụng app" phải luôn hiển thị trên Header để người dùng dễ dàng thay đổi key khi hết quota. 
  - Khi chưa có key, hiển thị Modal bắt buộc nhập.
  - Việc nhập key ban đầu trước khi dùng app, hướng dẫn người dùng vào https://aistudio.google.com/api-keys để lấy key API

## 3. Quản lý Trạng thái & Lỗi (State Management)
- **Hiển thị lỗi**:
  - Nếu tất cả các model đều thất bại -> Hiện thông báo lỗi màu đỏ, hiển thị nguyên văn lỗi từ API (VD: `429 RESOURCE_EXHAUSTED`).
  - Trạng thái các cột đang chờ phải chuyển thành **"Đã dừng do lỗi"**, tuyệt đối không được hiện "Hoàn tất" hoặc checkmark xanh nếu quy trình bị gián đoạn.
- **Tiến trình**:
  - Progress bar chỉ hiển thị trạng thái hoàn thành (xanh) khi bước đó thực sự thành công.

## 4. Triển khai (Deployment)
- **Nền tảng**: Vercel (giao diện + API serverless) hoặc tách đôi **Vercel + backend Node có ổ đĩa bền** (khuyến nghị khi dùng chính thức).
- **Chạy ngay trên Vercel (chế độ Dùng thử / xem trước)**:
  - File `vercel.json` đã cấu hình sẵn `buildCommand: "npm run build"`, `outputDirectory: "dist"`, rewrite `/api/(.*)` -> `/api` (`api/index.mjs`, được đóng gói từ `server/vercel.ts` bằng `esbuild`) và rewrite SPA `/((?!api/).*)` -> `/index.html`.
  - Đảm bảo trên Vercel Dashboard (**Settings → Build and Development Settings**) không bật Override `Build Command` thành `vite build` (để mặc định hoặc `npm run build`).
  - Thêm biến môi trường `SESSION_SECRET` (chuỗi ngẫu nhiên dài ≥ 32 ký tự) trên Vercel để phiên đăng nhập không bị đăng xuất giữa chừng.
  - **Lưu dữ liệu thật lâu dài ngay trên Vercel (miễn phí — khuyến nghị):**
    1. Trong Vercel Dashboard → dự án → tab **Storage** → **Create Database** → chọn **Neon** (Postgres, gói **Free**, 0 USD, không cần thẻ tín dụng, ưu tiên vùng `Washington, D.C. / iad1` cùng vùng với app) và kết nối vào dự án (`Production` & `Preview`).
    2. Vercel tự thêm biến `DATABASE_URL`. Sau khi **Redeploy**, app tự tạo 3 bảng (`app_kv`, `app_submissions`, `app_pdfs`), lưu bền toàn bộ dữ liệu thật + PDF (tối đa `4,5 MB`/file theo giới hạn Vercel Functions), và cảnh báo lưu trữ tạm tự biến mất.
    3. Nếu chưa gắn `DATABASE_URL`, dữ liệu thật chỉ lưu trong thư mục tạm (`/tmp/apptotoan-data`) nên sẽ mất khi serverless container khởi động lại.
- **Chạy chính thức lâu dài (tách đôi — khuyến nghị)**:
  1. Triển khai repo này bằng `Dockerfile` lên **Railway**, **Render** (gói có Persistent Disk), **Fly.io** hoặc VPS, gắn ổ đĩa bền vào `/data`.
  2. Cấu hình các biến môi trường trên backend:
     - `SESSION_SECRET`: chuỗi bí mật ngẫu nhiên dài (bắt buộc).
     - `DATA_DIR`: `/data` (thư mục ổ đĩa bền).
     - `OWNER_EMAIL`: email giáo viên chủ ứng dụng (mặc định `pqcuong.dhstoan@gmail.com`).
     - `TEACHER_ADMIN_PASSCODE`: mật khẩu khởi tạo cho tài khoản `thaycuong` (tùy chọn; có thể tạo qua màn hình lần đầu).
  3. Kiểm tra backend sống tại `https://<BACKEND_URL>/api/health` (trả về `"ok": true, "storage": "persistent"`).
  4. Trong `vercel.json`, đổi dòng `"destination": "/api"` thành `"destination": "https://<BACKEND_URL>/api/$1"` rồi đẩy lại lên GitHub để Vercel chuyển tiếp `/api/*` sang backend (hoặc mở trực tiếp ứng dụng tại `https://<BACKEND_URL>`).
  ```json
  {
    "rewrites": [
      { "source": "/api/(.*)", "destination": "https://<BACKEND_URL>/api/$1" },
      { "source": "/((?!api/).*)", "destination": "/index.html" }
    ]
  }
  ```
