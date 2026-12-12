# Spec: Bán và thu tiền ngay từ form lập đơn

Ngày: 12/12/2026 · Trạng thái: **đã làm, chờ nghiệm thu** · Nhánh: `fix/bugs` · **Không đổi cơ sở dữ liệu, không migration.**

## Vấn đề

Khách mua liền và trả tiền tại chỗ vẫn phải đi: lưu nháp, xác nhận, ghi giao hàng, ghi thu tiền. Bốn thao tác ở bốn chỗ cho một lần bán đã xong ngay tại quầy.

## Mục tiêu

Ở bước 3 (Kiểm tra) của form lập đơn, bấm một nút là đơn được tạo, xác nhận, giao đủ, thu đủ và ở trạng thái **Hoàn tất**.

## Quy tắc

- **R1** `POST /farms/:farmId/sales-orders/quick-sale` với `{ idempotencyKey, customerId, items: [{ batchId, quantity, unitPrice }], method, notes?, expectedDeliveryDate? }`.
- **R2** Chỉ **Chủ trại và Quản lý trại** (hai vai trò được xác nhận đơn và thu tiền). Quản lý khu vực và vai trò khác: 403.
- **R3** Cả bốn việc nằm trong **một giao dịch**. Lỗi ở bất kỳ bước nào thì không có đơn, không trừ cá, không ghi tiền.
- **R4** Áp đúng các điều kiện sẵn có: khách thuộc trại; lô sẵn sàng bán, ao/bể và khu vực đang hoạt động; số bán không vượt số **khả dụng** (ước tính trừ đang giữ).
- **R5** Đơn tạo ra có đủ dữ liệu như đơn đi luồng thường: người lập và người xác nhận là người bấm; một lần giao đủ mọi dòng; một khoản thu **bằng đúng tổng đơn** theo `method` (`cash` hoặc `bank_transfer`).
- **R6** Lô bán hết thì thành "đã bán" và ao/bể được giải phóng nếu không còn lô mở, như giao hàng thường. Lượng giữ của đơn khác không đổi.
- **R7** Máy chủ tự tính tổng tiền. Yêu cầu không có trường số tiền thu.
- **R8** Gửi lại cùng `idempotencyKey` và cùng nội dung thì trả đơn đã tạo, không bán lần hai. Cùng khoá nhưng nội dung khác: 409.
- **R9** Khoản thu và lần giao **không hoàn tác được**, nên giao diện phải hỏi lại trước khi gửi.
- **R10** Báo cáo doanh thu, "Đã thu", dashboard tính đơn này như mọi đơn khác.

## Giao diện (`/sales-orders`, form lập đơn mới, bước 3 "Kiểm tra")

- Dòng chọn **Thanh toán** dưới ô tổng giá trị đơn: Tiền mặt (mặc định), Chuyển khoản.
- Nút **"Bán & thu tiền ngay"** cạnh "Lưu nháp".
- Ô ghi chú xanh ở bước 3 thêm câu: "Khách mua và trả tiền tại chỗ thì bấm Bán & thu tiền ngay."
- Bấm nút: kiểm dữ liệu như "Lưu nháp", rồi hộp xác nhận ghi rõ khách, tổng số con, số tiền, cách thu và câu "Không hoàn tác được".
- Xong thì đóng form, mở chi tiết đơn vừa tạo, báo "Đã bán và thu đủ tiền."
- Lỗi thì giữ nguyên form và hiện thông báo của máy chủ.
- Nút và ô thanh toán **không hiện** với quản lý khu vực, và khi đang sửa đơn nháp.
- Số tiền đồng chẵn không hiện `.00` (ví dụ `50 000 đ`); có phần lẻ thì vẫn hiện.

Nút "Lưu nháp" và luồng ba bước giữ nguyên cho đơn đặt trước.

## Thêm khách mới ngay trong form (bổ sung 12/12/2026)

- Bước 1 có nút **"Thêm khách mới"**. Bấm thì hai ô **họ tên** (bắt buộc) và **số điện thoại** (tuỳ chọn) hiện **ngay trong form**, không mở cửa sổ khác. Trang Khách hàng không đổi.
- "Lưu khách" (hoặc Enter) thì tạo khách, tự chọn khách đó và ẩn hai ô. "Hủy" thì ẩn, form giữ nguyên.
- Gõ tên mà chưa lưu, bấm "Tiếp tục" thì được nhắc bấm "Lưu khách".
- Không kiểm trùng tên hoặc số điện thoại, như trang Khách hàng hiện nay.

## Ngoài phạm vi

- Thu một phần hoặc ghi nợ khi bán nhanh.
- Khách lẻ không cần chọn khách (vẫn chọn ở bước 1).
- Quản lý khu vực bán nhanh.
- In hoá đơn.
- Trả hàng, hoàn tiền sau khi đã hoàn tất.

## Tiêu chí nghiệm thu

| Mã | Cho trước | Khi | Thì |
|---|---|---|---|
| AC1 | Lô sẵn sàng bán còn 100 con | Bán nhanh 10 con giá 5 000 | Đơn "Hoàn tất", đã giao 10/10, đã thu 50 000; lô còn 90 |
| AC2 | Lô còn đúng 10 con, không ai giữ | Bán nhanh 10 con | Lô "đã bán", ao/bể được giải phóng |
| AC3 | Lô còn 100, đơn khác giữ 95 | Bán nhanh 10 con | 409, không tạo gì |
| AC4 | Lô không còn sẵn sàng bán | Bán nhanh | 409, không tạo gì |
| AC5 | Quản lý khu vực | Mở form, hoặc gọi API | Không có nút; API trả 403 |
| AC6 | Vừa bán nhanh | Gửi lại cùng khoá | Trả đúng đơn cũ, lô không bị trừ thêm |
| AC7 | Lỗi ở bước ghi thu tiền | Xem lại | Không có đơn, lô không đổi |
| AC8 | Hộp xác nhận | Bấm huỷ | Không gửi gì, form còn nguyên |

## Rủi ro

- **Bấm nhầm là không sửa được.** Hộp xác nhận (R9) là lớp chặn duy nhất.
- **Số lượng lô là ước tính.** Bán tại chỗ cần đếm thật trước khi bấm, như khi ghi giao hàng.
