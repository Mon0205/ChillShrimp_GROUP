# Spec: Lời mời hết hạn hiện "Hết hạn" và có nút "Mời lại"

Ngày: 12/12/2026 · Trạng thái: **đã làm, chờ nghiệm thu** · Nhánh: `fix/bugs`

Nguồn: góp ý của đồng nghiệp: "lời mời hết hạn báo hết hạn và có nút mời lại, chứ không phải mời lại rồi lời mời cũ chuyển qua cancel". **Không đổi cơ sở dữ liệu, không migration.**

## Hiện trạng

- Lời mời có hạn 24 giờ. "Hết hạn" không được ghi vào `status` mà suy ra từ `expires_at`.
- `listInvitations` chỉ trả lời mời còn hạn, nên quá 24 giờ là dòng đó **biến mất** khỏi trang Thành viên.
- Muốn mời lại phải bấm "Thêm người dùng" và nhập lại email, chức vụ, khu vực. `createInvitation` chuyển lời mời cũ sang `cancelled` và tạo dòng mới.

## Mục tiêu

Người mời thấy lời mời nào đã hết hạn và gửi lại bằng một nút bấm, không nhập lại và không sinh dòng mới.

## Cách làm

**Gia hạn chính lời mời cũ:** thay mã liên kết, đặt hạn mới 24 giờ, gửi lại email. `status` vẫn là `pending`.

| `status` | `expires_at` | Trang Thành viên |
|---|---|---|
| `pending` | còn hạn | "Chờ xác nhận", nút Thu hồi |
| `pending` | đã qua | **"Hết hạn"**, nút **Mời lại** và Thu hồi |
| `accepted`, `cancelled` | bất kỳ | Không hiện (như cũ) |

Phương án đã loại: tạo lời mời mới bằng API sẵn có. Cách đó vẫn chuyển lời mời cũ sang `cancelled`, đúng điều góp ý muốn bỏ.

## Quy tắc

- **R1** Danh sách lời mời trả cả lời mời `pending` đã hết hạn, kèm cờ `expired` do máy chủ tính (không dựa vào đồng hồ trình duyệt). Phạm vi xem không đổi.
- **R2** Ở mọi chỗ khác, lời mời hết hạn **vẫn không được tính là đang chờ**: kiểm tra email, ngừng khu vực, lưu trữ trại, tạo lời mời mới.
- **R3** `POST /users/invitations/:invitationId/resend` chỉ áp dụng cho lời mời `pending` **đã hết hạn**. Còn hạn thì 409. Đã nhận, đã thu hồi hoặc không tồn tại thì 404.
- **R4** Quyền giống thu hồi lời mời: Chủ trại mọi lời mời; Quản lý trại trừ lời mời Chủ trại; Quản lý khu vực chỉ lời mời Kỹ thuật viên trong khu của mình; vai trò khác 403.
- **R5** Không gửi lại, trả 409, khi: email đã có tài khoản; email đang có một lời mời khác còn hạn trong trại; khu vực của lời mời đã ngừng; trại đã ngừng.
- **R6** Chức vụ, khu vực và email giữ nguyên. `token_hash` và `expires_at` được thay; `invited_by` ghi người bấm mời lại. Liên kết cũ không dùng được nữa.
- **R7** Chưa cấu hình gửi email thì 503 và không đổi gì. Gửi email lỗi thì **trả lời mời về đúng trạng thái hết hạn trước đó** và báo 502.
- **R8** Hai người bấm cùng lúc: chỉ một lần thành công, lần kia 409, chỉ một email được gửi.
- **R9** Không giới hạn số lần mời lại. Vì chỉ mời lại được khi đã hết hạn, tối đa một lần mỗi 24 giờ cho mỗi lời mời.

## Giao diện (`/users`)

- Chip trạng thái "Hết hạn", màu lỗi. Cột "Ngày tham gia" vẫn ghi "Chưa tham gia".
- Dòng hết hạn có nút "Mời lại" (biểu tượng gửi lại thư) và nút "Thu hồi" sẵn có. Không có nút sửa thành viên.
- Đang gửi thì nút quay và không bấm lại được. Xong hiện thông báo "Đã gửi lại lời mời tới <email>." và dòng trở về "Chờ xác nhận". Lỗi thì hiện thông báo của máy chủ.

## Ngoài phạm vi

- Gửi lại lời mời **còn hạn**.
- Tự động gửi lại hoặc nhắc trước khi hết hạn.
- Khôi phục các lời mời đã bị chuyển sang `cancelled` trước đây.

## Tiêu chí nghiệm thu

| Mã | Cho trước | Khi | Thì |
|---|---|---|---|
| AC1 | Lời mời quá 24 giờ | Mở trang Thành viên | Hiện "Hết hạn" và nút "Mời lại" |
| AC2 | Dòng ở AC1 | Bấm "Mời lại" | Có email mới; cùng dòng đó thành "Chờ xác nhận"; không thêm dòng |
| AC3 | Sau AC2 | Mở liên kết cũ / liên kết mới | Cũ báo không hợp lệ; mới đặt mật khẩu được |
| AC4 | Lời mời còn hạn | Xem, hoặc gọi API mời lại | Không có nút; API trả 409 |
| AC5 | Quản lý khu vực, lời mời ngoài quyền | Gọi API | 403, không đổi gì |
| AC6 | Email đã có tài khoản, hoặc khu vực đã ngừng | Mời lại | 409, lời mời vẫn hết hạn |
| AC7 | Gửi email lỗi | Mời lại | 502, lời mời vẫn hết hạn, bấm lại được |
| AC8 | Trại chỉ có lời mời hết hạn | Ngừng khu vực, lưu trữ trại | Không bị chặn |
| AC9 | Dòng hết hạn | Thu hồi | Biến khỏi danh sách |

## Rủi ro

- **Lời mời hết hạn từ trước sẽ hiện lại** trên trang Thành viên sau khi triển khai. Đúng mục tiêu, nhưng người dùng cần được báo; không cần thì bấm Thu hồi.
