# Kế hoạch dọn lịch sử chat sau 90 ngày

**Mục tiêu.** Xóa cứng lượt chat hết hạn và thu hồi dung lượng của bảng đang hoạt động. BE sở hữu dữ liệu và job. Giờ dùng trong kế hoạch là UTC+07:00.

## 1. Chốt ngưỡng và đo hiện trạng

- Giữ tối thiểu 90 ngày theo `created_at`. Chia partition theo ngày. Chỉ xóa khi **cận trên loại trừ** của cả partition nhỏ hơn hoặc bằng `now - 90 ngày`. Nếu job chạy ở đầu ngày, lượt hết hạn giữa ngày được dọn vào lần chạy kế tiếp. Lượt dưới 90 ngày luôn được giữ.
- Trên Neon, kiểm tra chỉ đọc số dòng, ngày ghi sớm nhất, tổng dung lượng bảng cùng index, lịch sử Prisma đã áp dụng và cửa sổ khôi phục của branch đang dùng. Tạo một branch thử nghiệm trước khi viết hoặc chạy migration ảnh hưởng đến lịch sử thật.
- Kiểm tra repo và database xem có khóa ngoại nào tham chiếu riêng `chat_turns.id`. PostgreSQL yêu cầu khóa duy nhất của bảng phân vùng chứa cột phân vùng. Kế hoạch dùng khóa `(id, created_at)`, còn API và FE tiếp tục dùng UUID `id` do BE tạo. Nếu có phụ thuộc yêu cầu tính duy nhất của riêng `id` tại DB, phải giải quyết trước khi chọn thiết kế khóa.

## 2. Tạo migration trong BE

- Thêm migration mới vào `BE/prisma/migrations/` và cập nhật model `ChatTurn` trong `BE/prisma/schema.prisma`. Giữ nguyên các cột, UUID hiện có, số token, khóa ngoại người dùng/trại, cascade và index lịch sử theo trại/người dùng/thời gian.
- Tạo bảng thay thế phân vùng theo `created_at`, tạo partition theo ngày có dữ liệu và tạo trước 7 ngày tiếp theo. Chuyển toàn bộ dữ liệu cũ, kể cả dữ liệu quá hạn. Migration chuyển cấu trúc và giữ dữ liệu để lần xóa thật có thể kiểm tra riêng.
- Thử quy trình sao chép và đổi bảng trong transaction trên branch thử. Đối chiếu số lượng, ID, thời điểm và số token trước/sau. Nếu bảng nhỏ, dùng một cửa sổ bảo trì ngắn để chặn ghi trong lúc chuyển. Nếu đo thấy thời gian khóa vượt mức chấp nhận, lập bước sao chép theo lô và đồng bộ phần ghi phát sinh trước khi đổi bảng.
- Áp dụng trên branch thử bằng luồng deploy hiện có của BE. Kiểm tra migrate status và sinh Prisma Client, xác nhận lần deploy tiếp theo không làm mất partition. Giữ bản bảng cũ qua bước xác minh hoặc dùng branch khôi phục. Xử lý bản cũ khi xác nhận cutover và phạm vi khôi phục để tránh giữ thêm dung lượng vô thời hạn.

## 3. Thêm job bảo trì và chế độ xem trước

- Đặt logic tại `BE/src/services/chat/cleanup.service.js`. Đăng ký lịch chạy một lần mỗi ngày sau khi BE đã migrate. Chế độ preview báo kết quả qua log BE. Khi khởi động lại sau giờ chạy, job có thể dọn bù.
- Dùng advisory lock và kiểm tra danh sách partition thực thuộc bảng cha để hai replica không cùng dọn. Luôn tạo trước partition tương lai. Xác định partition cần xóa bằng tên, ranh giới và bảng cha đã xác thực. Giữ thời gian chờ lock ngắn để chat tiếp tục phục vụ nếu job phải hoãn.
- Dry-run in tên, khoảng ngày và dung lượng dự kiến thu hồi. Lần chạy thật drop các partition đủ điều kiện. Ghi log số partition đã xóa, dung lượng trước/sau và lỗi nếu có. Không ghi nội dung chat vào log.
- Khi dùng lịch 02:00, chỉ xóa partition đã hết hạn toàn bộ tại thời điểm đó. Ví dụ lượt từ tối ngày thứ 90 có thể được giữ thêm đến lần dọn sáng hôm sau.

## 4. Kiểm thử và triển khai

- Trên branch thử, seed lượt mới, lượt ngay sát mốc 90 ngày, lượt hoàn toàn quá hạn, dữ liệu ở nhiều trại và người dùng khác nhau. Xác nhận dry-run không xóa gì, job thật chỉ xóa partition hết hạn và chạy lại không lỗi.
- Kiểm tra đọc và ghi chat, 6 lượt gửi LLM, 30 lượt hiển thị, số token, phạm vi người dùng/trại, hành vi khi job chạy đồng thời với lượt chat và khi hai instance khởi động cùng lúc.
- Đo `pg_total_relation_size` của từng partition và tổng các partition đang gắn vào bảng cha trước/sau. Xác nhận dung lượng hoạt động giảm sau commit. Theo dõi dung lượng Neon riêng vì lịch sử phục hồi có thể tiếp tục chiếm chỗ trong thời gian lưu.
- Trước lần dọn dữ liệu thật đầu tiên, xem kết quả dry-run và xác nhận chính sách xóa với người quản lý dữ liệu. Chỉ bật lịch xóa sau khi cutover và kiểm tra phạm vi đã đạt.

## Phạm vi

FE và CHAT_SERVICE tiếp tục dùng API chat hiện có. Kế hoạch này chưa tạo migration, chưa bật lịch và chưa xóa dữ liệu.
