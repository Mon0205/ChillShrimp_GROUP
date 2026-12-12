# Spec: Đơn bán đã đóng phải nhìn ra ngay và giữ số khách đặt

Ngày: 12/12/2026 · Trạng thái: **đã làm, chờ nghiệm thu** · Nhánh: `fix/bugs` · Spec này mô tả đúng một commit.

Nguồn: góp ý của đồng nghiệp: "đóng đơn nhưng không có note đơn đó bị đóng, nhìn vào như một đơn bình thường, chỉ có ghi chú". Tiếp nối [Gói 2](2026-12-10-goi-2-dong-don-giao-mot-phan-spec.md). **Không đổi cơ sở dữ liệu, không migration.**

## Vấn đề

Đóng đơn giao một phần đang **thu nhỏ đơn về số đã giao**: giảm số đặt, xoá dòng chưa giao. Sau đó `refreshStatus` đặt `delivered` hoặc `completed`. Hệ quả:

- Trên danh sách và chi tiết, đơn đã đóng giống hệt đơn giao đủ. Dấu vết chỉ có trong ghi chú.
- **Số khách đặt ban đầu bị mất.** Khách đặt 50 con, giao 25 rồi đóng thì đơn hiện `25 / 25`.

## Thay đổi

### 1. Ghi nhận việc đóng bằng ba cột huỷ đơn

Đóng đơn về nghĩa là **huỷ phần còn lại**, nên ghi `cancelled_by`, `cancelled_at`, `cancellation_reason`. Trạng thái đơn không đổi.

| `status` | `cancelled_at` | Nghĩa |
|---|---|---|
| `delivered`, `completed` | trống | Đơn bình thường |
| `delivered`, `completed` | có giá trị | **Đơn đã đóng** |
| `cancelled` | có giá trị | Đơn huỷ |

Cơ sở dữ liệu không ràng buộc ba cột này với `status`. Chỉ `cancelSalesOrder` ghi chúng ở luồng khác, và chỉ nhận đơn chưa giao.

### 2. Giữ nguyên số đặt

Đóng đơn không sửa số lượng và không xoá dòng nào. Chỉ tổng tiền được tính lại theo số đã giao.

## Quy tắc

- **R1** Đóng đơn ghi người đóng, thời điểm và lý do, trong cùng giao dịch với các thay đổi khác. Đóng thất bại thì không đổi gì.
- **R2** Dòng đơn giữ nguyên `quantity` và `line_total`, kể cả dòng chưa giao con nào. `total_amount` bằng tổng `số đã giao × đơn giá`.
- **R3** Lượng giữ của phần không giao trả về lô.
- **R4** Tiền đã thu vượt giá trị đã giao coi là hoàn lại khách, người đóng phải xác nhận (không đổi so với Gói 2).
- **R5** Đơn đã đóng không còn gì để giao: `refreshStatus` chỉ đặt `delivered` (còn nợ) hoặc `completed` (thu đủ). Thu tiền sau khi đóng không đưa đơn về "Giao một phần".
- **R6** Đơn đã đóng là đơn có `cancelled_at` và `status` khác `cancelled`.
- **R7** Dữ liệu gửi lên không đặt được ba cột ở R1; chỉ máy chủ ghi.
- **R8** Quyền xem, quyền đóng đơn, công nợ, doanh thu và dashboard không đổi.
- **R9** Báo cáo theo lô: số đặt của đơn đã đóng tính bằng số đã giao, để số liệu giống cách cũ. Lô có số đặt bằng 0 và chưa giao gì không hiện.

## Giao diện (`/sales-orders`)

| Chỗ | Đơn đã đóng hiện |
|---|---|
| Danh sách, cột "Giao giống" | chip màu cảnh báo "Giao thiếu", "Đặt 50 · đã giao 25 con", thanh tiến độ theo số đã giao |
| Danh sách, cột "Trạng thái" | chip trạng thái như cũ và chip **"Đã đóng"** |
| Đầu cửa sổ chi tiết | thêm chip "Đã đóng", thẳng hàng với hai chip sẵn có |
| Thông tin đơn hàng | Người đóng đơn, Thời điểm đóng, Lý do đóng |
| Bảng giống trong đơn | "Đặt" là số ban đầu; "Thành tiền" tính theo số đã giao |
| Tab giao hàng | "Giao thiếu", "Đặt 50 · đã giao 25 con" |

Đơn không đóng hiển thị như trước.

## Ngoài phạm vi

- Tab hoặc bộ lọc riêng cho đơn đã đóng.
- Đổi chữ "Đã giao đủ" ở chip trạng thái của đơn đã đóng còn nợ.
- Hai góp ý còn lại: dấu ngăn cách số, mời lại lời mời hết hạn.

## Đơn đã đóng trước commit này

Các đơn này không có ba giá trị ở R1 nên không có nhãn, và **số đặt đã bị ghi đè**; số bị bỏ chỉ còn trong ghi chú. Commit này không sửa dữ liệu cũ. Nếu cần gắn nhãn hoặc khôi phục số đặt thì cập nhật dữ liệu riêng, sau khi được duyệt.

## Trong commit này

| File | Nội dung |
|---|---|
| `BE/src/services/sales/sales.service.js` | `closeSalesOrder` ghi ba cột, giữ số đặt; `refreshStatus` coi đơn đã đóng là xong |
| `BE/src/services/sales/revenue-report.service.js` | Số đặt theo lô của đơn đã đóng (R9) |
| `FE/src/pages/sales-orders/index.vue` | Phần giao diện ở trên |
| `BE/test/sales-order-close.test.js` | Giữ số đặt, ghi ba cột, thu tiền sau khi đóng |
| `docs/05-business-domain/ALERTS-AND-SALES.md` | Quy ước đóng đơn mới |

## Tiêu chí nghiệm thu

| Mã | Cho trước | Khi | Thì |
|---|---|---|---|
| AC1 | Đơn đặt 50, đã giao 25 | Đóng đơn | Hiện "Đặt 50 · đã giao 25 con", chip "Giao thiếu" và "Đã đóng"; chi tiết hiện người đóng, thời điểm, lý do |
| AC2 | Đơn ở AC1 | Xem tiền | Giá trị đơn và còn phải thu tính theo 25 con |
| AC3 | Đơn đã đóng còn nợ | Thu đủ tiền | "Hoàn tất", chip "Đã đóng" và số đặt vẫn còn |
| AC4 | Đơn giao đủ, đơn huỷ, đơn nháp | Xem | Không có chip "Đã đóng" |
| AC5 | Đóng đơn bị lỗi giữa chừng | Xem lại | Đơn không đổi |
| AC6 | Đơn đã đóng | Xem báo cáo doanh thu và báo cáo theo lô | Số liệu giống cách đóng cũ |
| AC7 | Màn hình hẹp | Xem danh sách | Chip đủ chữ, không vỡ bố cục |

## Kết quả kiểm (12/12/2026)

- Test BE 190/190 đạt; FE build được.
- Luồng đóng đơn chạy trên Postgres tạm: giữ số đặt, trả lượng giữ, thu nốt thì "Hoàn tất", không giao thêm được, báo cáo theo lô đúng R9.
- Nghiệm thu tay trên giao diện: đang làm.

## Rủi ro

- **Tên cột không đúng nghĩa.** Truy vấn tìm đơn huỷ phải dựa vào `status = 'cancelled'`, không dựa vào `cancelled_at`.
- **Số đặt không còn bằng số sẽ giao.** Chỗ nào tính "còn phải giao" bằng `quantity − delivered_quantity` phải loại đơn đã đóng. Hiện các chỗ đó đều lọc theo `status` `confirmed` hoặc `partially_delivered` nên không bị ảnh hưởng.
