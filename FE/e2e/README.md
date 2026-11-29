# Môi trường kiểm tra cảnh báo realtime

Chạy từ thư mục gốc repository sau khi cài dependencies của cả `BE` và `FE`.
Fixture dùng API giả và thay Neon/database bằng dữ liệu trong bộ nhớ; không đọc `.env`, không ghi dữ liệu thật. Giao diện Vue, Socket.IO, proxy Vite, lifecycle đăng nhập và các request frontend vẫn chạy thật. Cổng test: 43173 và 43273.

Khởi động môi trường kiểm tra:

```bash
node BE/test-support/realtime-browser-server.mjs
```

Khi terminal báo `REALTIME_BROWSER_FIXTURE_READY`, môi trường sẵn sàng để kiểm tra thủ công. Dừng bằng Ctrl+C sau khi kiểm tra.
