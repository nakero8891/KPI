# Hướng dẫn cài đặt & sử dụng Chrome Extension SNV Sơn La (v2.0)

Phiên bản **v2.0** bổ sung cơ chế **tự động bắt trực tiếp 4 API JSON của VNPT-iOffice 4.0** (`*.vnptioffice.vn`) ở chế độ chỉ-đọc:
1. `/api/van-ban-den/van-ban-den-chi-tiet` (chi tiết Văn bản đến)
2. `/api/van-ban-den/but-phe-lanh-dao-chuoi` (chuỗi Bút phê lãnh đạo Sở & Phòng, phân biệt `ma_yeu_cau: 2` xử lý chính với `ma_yeu_cau: 3` xem để biết)
3. `/api/van-ban-di/chi-tiet-van-ban-di` (chi tiết Văn bản đi)
4. `/api/van-ban/danh-sach-van-ban-lien-quan-dinh-kem` (văn bản đến gốc được phúc đáp/trả lời)

## 1. Cập nhật / Cài đặt trên Chrome hoặc Edge
1. Giải nén tệp `snv_sonla_chrome_extension_v2.zip` đè vào thư mục `D:\KPI v2\chrome-extension`.
2. Mở `chrome://extensions` (hoặc `edge://extensions`), bật **Developer mode**.
   - Nếu cài mới: bấm **Load unpacked** -> chọn `D:\KPI v2\chrome-extension`.
   - Nếu đã cài bản cũ: bấm nút **Tải lại (Reload ↻)** trên thẻ Extension.
3. **Quan trọng**: Nhấn **F5** để tải lại tab VNPT-iOffice đang mở 1 lần duy nhất để script lắng nghe API kích hoạt.

## 2. Cách sử dụng siêu nhanh với Side Panel
1. Mở trang VNPT-iOffice (`snvsonla.vnptioffice.vn`).
2. Bấm biểu tượng Extension -> đăng nhập bằng tài khoản đơn vị (`vps`, `khtc`, `tccb`, ...), sau đó nhấn biểu tượng **◫** ở góc trên bên phải để mở **Bảng bên cạnh (Side Panel)**.
3. **Giao nhiệm vụ từ Văn bản đến**: Bấm mở bất kỳ Văn bản đến nào trên iOffice -> bảng bên cạnh **tự động điền sẵn** số/ký hiệu, trích yếu, nguồn giao, ngày ban hành, hạn xử lý, phòng chủ trì/phối hợp, chuyên viên tham mưu và chuỗi bút phê -> kiểm tra rồi bấm **✓ Tạo nhiệm vụ trên Hệ thống**.
4. **Phản hồi nhiệm vụ từ Văn bản đi**: Bấm mở bất kỳ Văn bản đi nào trên iOffice -> bảng bên cạnh **tự động lấy văn bản liên quan đính kèm** (ví dụ `9978/UBND-THKT`), tự chọn đúng nhiệm vụ giao tương ứng và điền sẵn kết quả (`Đã ban hành VB số ... ngày ...`) -> bấm **✓ Gửi phản hồi nhiệm vụ**.
