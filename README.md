# ChillShrimp

Hệ thống quản lý trại tôm/cua giống.

## Chạy Docker khi phát triển

Tại thư mục gốc, chạy `docker compose up -d --build`, mở http://localhost:5173.
Cấu hình phát triển nằm trong `docker-compose.yml`: sửa `FE/src` sẽ cập nhật giao diện;
sửa `BE/src` hoặc `AI_SERVICE/app` sẽ tự khởi động lại service tương ứng.
Polling hỗ trợ thư mục Windows qua Docker Desktop. Dependencies được cài trong
image Linux, không dùng `node_modules` trên máy. Khi sửa dependencies, Dockerfile
hoặc biến môi trường, chạy lại lệnh trên. Backend vẫn tự chạy migration lúc khởi động.

Sau lần build đầu tiên, chỉ cần `docker compose up` để chạy. File Compose này dùng cho phát triển với tính năng tự nạp code; frontend bản build vẫn có trong Dockerfile để dùng khi triển khai.

- Frontend: Vue 3, Vuetify, Vite
- Backend: Node.js, Express, Neon Auth session
- ORM: Prisma
- Database: Neon PostgreSQL (cloud)
- Runtime thống nhất: Docker Compose

## Kiến trúc

```text
Browser
  │ http://localhost:5173
  ▼
┌─────────────────────────────────────────────────────┐
│ Frontend container                                   │
│ Vite + Vue 3 + Vuetify (image: chillshrimp-frontend) │
└───────────────────┬─────────────────────────────────┘
                    │ /api  (Vite proxy khi phát triển)
                    ▼
┌─────────────────────────────────────────────────────┐
│ Backend container                                    │
│ Express + Neon Auth + Prisma (image: chillshrimp-backend) │
└───────────────────┬─────────────────────────────────┘
                    │ DATABASE_URL + SSL
                    ▼
          ┌──────────────────────┐
          │ Neon PostgreSQL Cloud │
          └──────────────────────┘
```

Neon là database cloud nên Docker Compose **không chạy PostgreSQL local**. Connection string Neon chỉ nằm trong `BE/.env`; frontend không được chứa database URL, bí mật Neon Auth hoặc SMTP password.

## Cấu trúc project

```text
ChillShrimp_GROUP/
├── FE/                              # Vue 3 + Vuetify
│   ├── src/
│   │   ├── pages/                    # Login, dashboard, hồ sơ, đặt mật khẩu
│   │   ├── services/                 # API client
│   │   ├── composables/              # Auth, farm context và toast state
│   │   └── router/                   # Vue Router + route guard
│   ├── Dockerfile                    # Build Vite → Nginx image
│   └── nginx.conf                    # Proxy /api sang backend
├── BE/                              # Node.js / Express API
│   ├── src/
│   │   ├── config/                   # Prisma, Neon Auth và Cloudinary
│   │   ├── controllers/              # Nhận/trả HTTP, chia theo nghiệp vụ
│   │   ├── middlewares/              # Session, phân quyền trại, error handler
│   │   ├── routes/                   # Khai báo endpoint
│   │   ├── services/                 # Nghiệp vụ, dữ liệu và dịch vụ ngoài
│   │   ├── utils/                    # HTTP helper
│   │   ├── app.js                    # Ghép middleware/routes
│   │   └── server.js                 # Mở HTTP server port 8000
│   ├── prisma/
│   │   ├── schema.prisma             # Prisma models
│   │   ├── migrations/               # Version schema Neon
│   │   └── seed-admin.js             # Tạo tài khoản bootstrap đầu tiên
│   ├── Dockerfile                    # Express + Prisma image
│   └── .env.example                  # Mẫu cấu hình bí mật
├── AI_SERVICE/                       # Phân tích ảnh tôm giống
├── docker-compose.yml                # Chạy FE, BE và AI; tự nạp code
└── README.md
```

## Luồng xác thực và phân quyền

```text
Người dùng đăng nhập email/mật khẩu qua Neon Auth
  → Neon Auth duy trì cookie HttpOnly
  → Express kiểm tra phiên ứng dụng trong access_sessions
  → người dùng chọn farm đang làm việc
  → middleware tải farm_members theo (farm_id, user_id)
  → kiểm tra status, role và area_id
  → chỉ đọc/ghi dữ liệu thuộc farm được phép
```

Neon Auth quản lý password và cookie xác thực. `users` chỉ lưu danh tính dùng chung; role và trạng thái nằm trong `farm_members`. Một tài khoản được thiết kế để tham gia nhiều farm và có thể giữ role khác nhau ở từng farm.

Năm role nghiệp vụ là `OWNER`, `FARM_MANAGER`, `AREA_MANAGER`, `TECHNICIAN`, `WAREHOUSE_STAFF`. `ADMIN_EMAIL` xác định tài khoản quản trị toàn hệ thống: được xem và quản lý mọi trại với quyền tương đương chủ trại, kể cả khi chưa có phân công tại trại. Quyền này được kiểm tra ở backend qua email của phiên đăng nhập; không bổ sung role `admin` vào `farm_members`. Xem quyết định chuẩn và các khoảng cách hiện thực còn lại tại [ARCHITECTURE.md](./docs/02-architecture/ARCHITECTURE.md).

## Chuẩn bị Neon

1. Tạo project/database tại [Neon Console](https://console.neon.tech).
2. Vào **Connection Details** và copy connection string PostgreSQL có `sslmode=require`.
3. Tại root project, tạo file môi trường backend:

```powershell
Set-Location D:\PJ\ChillShrimp_GROUP
Copy-Item BE\.env.example BE\.env
```

4. Mở `BE/.env`, điền tối thiểu:

```dotenv
DATABASE_URL="postgresql://USER:PASSWORD@HOST/neondb?sslmode=require"
NEON_AUTH_URL="https://...neonauth.../neondb/auth"
NEON_AUTH_COOKIE_SECRET="chuoi-random-it-nhat-32-ky-tu"
ADMIN_EMAIL="admin@example.com"
ADMIN_PASSWORD="mat-khau-admin-it-nhat-8-ky-tu"
```

Tùy chọn: điền `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` để gửi email mời thật. Không có SMTP thì backend in link lời mời ra log để test.

> Không commit `BE/.env`, `.neon` hay connection string lên Git.

## Chạy bằng Docker Compose (khuyến nghị)

Yêu cầu: Docker Desktop đang chạy.

```powershell
Set-Location D:\PJ\ChillShrimp_GROUP
docker compose up --build -d
```

Lần khởi động đầu tiên, backend tự chạy `prisma migrate deploy`, sau đó khởi động Express. Xem trạng thái và log:

```powershell
docker compose ps
docker compose logs -f
```

Tạo tài khoản bootstrap đầu tiên (chạy một lần sau khi backend đã `healthy`):

```powershell
docker compose exec backend npm run seed:admin
```

Mở ứng dụng và API:

```text
Frontend: http://localhost:5173
Backend health: http://localhost:8000/api/health
Backend API: http://localhost:8000/api
```

Các lệnh Docker thường dùng:

```powershell
docker compose up -d                 # bật lại container đã build
docker compose up --build -d         # build lại image rồi bật
docker compose logs -f backend       # theo dõi backend
docker compose restart backend       # khởi động lại backend
docker compose down                  # dừng và xóa container/network
docker compose down --rmi local      # dừng và xóa image local của project
```

`docker compose down` không xóa dữ liệu Neon.

### Bảng lệnh Docker đầy đủ

| Mục đích | Lệnh PowerShell |
| --- | --- |
| Build image, chạy nền | `docker compose up --build -d` |
| Chạy lại image đã build | `docker compose up -d` |
| Xem trạng thái container | `docker compose ps` |
| Xem tất cả log liên tục | `docker compose logs -f` |
| Xem log backend | `docker compose logs -f backend` |
| Xem 100 dòng log mới nhất | `docker compose logs --tail=100 backend` |
| Restart backend sau đổi `.env` | `docker compose restart backend` |
| Vào shell Linux của backend | `docker compose exec backend sh` |
| Kiểm tra API health | `Invoke-WebRequest http://localhost:8000/api/health` |
| Kiểm tra migration trên Neon | `docker compose exec backend npm run migrate:status` |
| Chạy migration chờ (bình thường tự chạy lúc start) | `docker compose exec backend npm run migrate:deploy` |
| Tạo/cập nhật tài khoản bootstrap | `docker compose exec backend npm run seed:admin` |
| Dừng stack | `docker compose down` |
| Dừng và xóa image project | `docker compose down --rmi local` |

Sau khi đổi code backend/frontend, build lại:

```powershell
docker compose up --build -d
```

Sau khi chỉ đổi `BE/.env`, không cần build image:

```powershell
docker compose restart backend
```

## Chạy không dùng Docker

Chỉ dùng khi phát triển giao diện/API riêng lẻ.

Terminal backend:

```powershell
Set-Location D:\PJ\ChillShrimp_GROUP\BE
npm install
npm run prisma:generate
npm run migrate:deploy
npm run seed:admin
npm run dev
```

Terminal frontend khác:

```powershell
Set-Location D:\PJ\ChillShrimp_GROUP\FE
Copy-Item .env.example .env
npm install
npm run dev
```

Mặc định `FE/.env` dùng `VITE_API_URL=http://localhost:8000/api`. Khi chạy Docker, frontend build dùng `/api` và Nginx tự chuyển tiếp request tới backend.

### Lệnh local đầy đủ

| Vị trí | Mục đích | Lệnh |
| --- | --- | --- |
| `BE/` | Cài backend | `npm install` |
| `BE/` | Sinh Prisma Client | `npm run prisma:generate` |
| `BE/` | Kiểm tra schema Prisma | `npx prisma validate` |
| `BE/` | Kiểm tra trạng thái migration | `npm run migrate:status` |
| `BE/` | Áp dụng migration Neon | `npm run migrate:deploy` |
| `BE/` | Tạo/cập nhật tài khoản bootstrap | `npm run seed:admin` |
| `BE/` | Chạy Express có tự reload | `npm run dev` |
| `BE/` | Chạy Express production | `npm start` |
| `FE/` | Cài frontend | `npm install` |
| `FE/` | Chạy Vite dev server | `npm run dev` |
| `FE/` | Kiểm tra build production | `npm run build` |
| `FE/` | Xem thử bản build | `npm run preview` |

## Database migration

### Quy ước tên migration

Migration mới phải đặt tên theo dạng `yyyymmdd_STT_ten_migration`. `STT` gồm ba chữ số, bắt đầu từ `001` và tăng theo thứ tự tạo trong cùng ngày.

Ví dụ: `20260902_001_add_farm_code`, `20260902_002_area_scoped_roles`.

Dạng ngày dùng thứ tự năm-tháng-ngày để Prisma sắp xếp migration đúng theo thời gian. Không đổi tên hoặc sửa nội dung migration đã áp dụng lên Neon để tránh sai lệch lịch sử trong `_prisma_migrations`.

Schema Prisma nằm tại `BE/prisma/schema.prisma`; migration nằm tại `BE/prisma/migrations/`.

Khi thêm trường `phone` vào `User`:

1. Thêm `phone String?` vào model `User` trong `schema.prisma` nếu chưa có.
2. Tạo migration trong môi trường có `DATABASE_URL`:

```powershell
Set-Location D:\PJ\ChillShrimp_GROUP\BE
npx prisma migrate dev --name add_phone_to_users
```

3. Commit file migration mới.
4. Áp dụng lên Neon:

```powershell
npm run migrate:deploy
```

Kiểm tra trước/sau khi deploy:

```powershell
npm run migrate:status
```

Nếu migration vừa tạo có SQL trigger, view hoặc SQL PostgreSQL đặc biệt, dùng `--create-only` để Prisma tạo file nhưng chưa chạy; sau đó sửa `migration.sql`, review và mới deploy:

```powershell
npx prisma migrate dev --create-only --name add_feature_name
# sửa BE/prisma/migrations/<timestamp>_add_feature_name/migration.sql
npm run migrate:deploy
```

Không sửa file migration đã chạy trên Neon. Muốn hoàn tác production thì tạo migration mới có thay đổi ngược lại. Trigger `set_updated_at` chỉ cập nhật thời gian sửa bản ghi; logic nghiệp vụ nằm ở Express/Prisma.

> Không chạy `npx prisma migrate reset` với Neon production: lệnh này xóa dữ liệu rồi chạy lại migrations. Prisma không có lệnh `migrate down` tự động cho migration đã chạy thành công.

### Lưu ý quan trọng về nhiều migration và rollback

`npm run migrate:deploy` (hoặc `docker compose exec backend npm run migrate:deploy`) tự tìm **tất cả** thư mục migration chưa chạy trong `BE/prisma/migrations/` và chạy chúng theo timestamp. Không cần chạy từng file.

```text
20260816160000_initial_neon  → đã chạy
20260817090000_add_phone     → chưa chạy
20260817100000_create_ponds  → chưa chạy

migrate:deploy chạy add_phone, sau đó create_ponds.
```

Không làm theo quy trình `chạy down.sql → xóa migration.sql (up) → chạy lại toàn bộ`. Neon ghi nhận migration đã chạy trong bảng `_prisma_migrations`; xóa file `migration.sql` sẽ làm source code và lịch sử database bị lệch.

| Tình huống | Cách xử lý đúng |
| --- | --- |
| Migration mới chưa deploy | Có thể sửa/xóa file migration đó rồi tạo lại. |
| Migration đã chạy thành công trên Neon | Tạo **migration mới** chứa SQL ngược lại, sau đó chạy `migrate:deploy`. |
| Migration lỗi giữa chừng | Có thể dùng `down.sql` thủ công, chạy SQL rollback rồi đánh dấu migration rolled back. |
| Neon dev/test có thể mất dữ liệu | Dùng `npx prisma migrate reset` để xóa database và chạy lại mọi migration up. Không dùng production. |

Ví dụ migration `add_phone` đã chạy thành công thì rollback bằng migration mới `remove_phone`:

```sql
alter table "users" drop column "phone";
```

Với migration lỗi giữa chừng, mới tạo `down.sql` thủ công trong thư mục migration và chạy:

```powershell
docker compose exec backend npx prisma db execute --file ./prisma/migrations/<timestamp>_add_phone/down.sql
docker compose exec backend npx prisma migrate resolve --rolled-back <timestamp>_add_phone
```

`migrate resolve` chỉ cập nhật lịch sử Prisma, không chạy SQL. Nếu một ngày cần workflow `up/down` tự động cho mọi migration, phải chuyển hẳn migration tool sang `node-pg-migrate`, Knex hoặc Sequelize; không chạy song song với Prisma Migrate trên cùng database.

## API hiện có

| Method | Endpoint | Mục đích |
| --- | --- | --- |
| POST | `/api/auth/login` | Đăng nhập và tạo phiên ứng dụng |
| POST | `/api/auth/logout` | Đăng xuất và hủy phiên |
| GET | `/api/auth/me` | Lấy user hiện tại |
| GET/PATCH | `/api/users/me` | Xem/cập nhật hồ sơ cá nhân |
| GET | `/api/users/invitation/:token` | Xem thông tin lời mời |
| POST | `/api/users/accept-invitation` | Đặt mật khẩu và nhận lời mời |
| GET/POST | `/api/farms` | Xem/tạo trại |
| PATCH/DELETE | `/api/farms/:farmId` | Sửa/xóa trại |
| GET/POST | `/api/farms/:farmId/areas` | Xem/tạo khu vực theo quyền |
| GET | `/api/users?farmId=:farmId` | Xem thành viên của farm |
| GET | `/api/users/invitations/check-email?farmId=:farmId` | Kiểm tra email trước khi mời |
| GET/POST | `/api/users/invitations` | Xem hoặc tạo lời mời; `farmId` nằm ở query khi GET và body khi POST |

Neon Auth session được giữ bằng cookie `HttpOnly`; frontend gửi request API với `credentials: include`. Không lưu JWT trong `localStorage`.

Quyền `FARM_MANAGER` (Quản lý trại) quản lý toàn bộ khu vực, ao/bể, nghiệp vụ và người dùng thuộc đúng trại được phân công. Không có quyền toàn hệ thống, tạo trại mới hay cấp quyền `OWNER`; không cần `area_id`. Tài khoản này vẫn chịu kiểm tra trạng thái membership/trại và giới hạn một trại tại database.

## Trợ lý chat

Sao chép `CHAT_SERVICE/.env.example` sang `CHAT_SERVICE/.env`, điền
`API_KEY` và `MODEL` của nhà cung cấp hỗ trợ API Chat
Completions và function calling. Có thể cấu hình `BASE_URL` nếu
dùng nhà cung cấp khác. Sau đó chạy `docker compose up -d --build`.

Nút **Trợ lý AI** xuất hiện khi đã chọn trại. Chat hỗ trợ xem việc hôm nay, chỉ số nước, lô giống, tồn kho, yêu cầu vật tư và lịch sử cấp vật tư theo quyền. Câu yêu cầu ghi nhật ký tạo dữ liệu điền sẵn cho
form cho ăn, đo nước hoặc thay nước. Người dùng kiểm tra và bấm **Lưu**
trên form hiện có.

Chat service chạy trong mạng Compose và chỉ gọi các tool tra cứu thông
qua BE. BE giữ cookie phiên và kiểm tra quyền trên các API hiện có. Nhà
cung cấp LLM nhận nội dung chat và kết quả tra cứu cần cho câu trả lời.

BE lưu lịch sử và số token từng lượt theo tài khoản và trại trong bảng
`chat_turns` của PostgreSQL. Migration Prisma nằm trong `BE/prisma/migrations`
và được áp dụng bởi quy trình migration của BE khi chạy Docker Compose.
Compose ở thư mục gốc chạy chat service cùng hệ thống bằng image Node. Khi schema Prisma thay đổi, build lại backend để sinh Prisma Client.

BE gửi tối đa sáu lượt trước cho chat service. Chat service khai báo tên,
mô tả và tham số tool trong `CHAT_SERVICE/tools/`. Mỗi lần gọi model
gửi danh sách tool và cộng số token đầu vào, đầu ra do nhà cung cấp báo
vào số liệu của lượt hỏi. BE nhận và lưu kết quả cùng số liệu token.

Để bật tìm kiếm web, thêm `TAVILY_API_KEY` vào `CHAT_SERVICE/.env` và tạo
lại container bằng `docker compose up -d --force-recreate --no-deps chat-service`.
Gemini tiếp tục xử lý hội thoại qua `API_KEY` và `MODEL`. Tool `web_search`
dùng Tavily Basic Search và hiển thị các liên kết nguồn trong chat.
Kết quả web chỉ hiển thị trong phiên chat hiện tại, còn BE lưu câu hỏi
và số token.

### Dọn lịch sử chat

BE kiểm tra partition lúc khởi động và mỗi ngày lúc 02:00 giờ Việt Nam.
Bảng `chat_turns` được phân theo ngày. Một partition chỉ đủ điều kiện
xóa khi toàn bộ lượt chat trong partition đã qua 90 ngày.

Chế độ mặc định `CHAT_RETENTION_MODE=preview` tạo trước partition và
ghi danh sách partition hết hạn vào log BE khi có dữ liệu cần dọn.
Đặt `CHAT_RETENTION_MODE=delete` trong `BE/.env` và tạo lại container
backend để bật xóa tự động. Xóa partition thu hồi dung lượng của bảng
đang hoạt động. Neon có thể còn giữ dữ liệu trong cửa sổ khôi phục
theo cấu hình của project.
