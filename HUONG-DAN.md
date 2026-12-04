# An Tâm MultiCam – Hướng dẫn

App quay nhiều góc bằng nhiều điện thoại. Bấm 1 nút hoặc ra lệnh bằng giọng nói. Video từ mọi máy tự chuyển về máy điều khiển.
**Không cần Mac, không cần Wi-Fi văn phòng, không mất phí.**

## Chi phí: 0 đồng
| Phần | Dùng gì | Phí |
|---|---|---|
| Nơi đặt app | GitHub Pages | Miễn phí |
| Giới thiệu các máy với nhau | Máy chủ PeerJS công cộng | Miễn phí |
| Nhận giọng nói tiếng Việt | Có sẵn trong Safari / Chrome | Miễn phí |
| Cài lên máy | Mở link → "Thêm vào MH chính" | Không qua App Store, không phí Apple |

## 1. Quản trị (máy điều khiển)
1. Mở link app bằng **Safari** → bấm **＋ Tạo phòng quay mới**.
2. App tạo ra 2 link:
   - **Link máy quay**: bấm **📱 Mời máy quay** → hiện mã QR, hoặc gửi qua Zalo.
   - **Link quản trị** (trong ⚙ Cài đặt): ai có link này sẽ điều khiển được. **Chỉ gửi người tin cậy.**
3. Bấm Chia sẻ → **Thêm vào MH chính** để có biểu tượng app.

## 2. Máy quay
1. Quét mã QR hoặc mở link máy quay bằng **Safari**.
2. Đặt tên góc, chọn cam trước/sau, chất lượng, khung dọc/ngang → **Bật máy quay & vào phòng** → cho phép Camera, Micro.
3. Thấy chữ **"Đã kết nối ✓"** là xong.

## 3. Mạng khi đi quay (không có Wi-Fi)
- Bật **Điểm truy cập cá nhân** (4G) trên 1 iPhone (nên là máy điều khiển). Các máy còn lại bắt vào điểm phát đó.
- Video truyền thẳng giữa các máy trong điểm phát, **không tốn dung lượng 4G**. Chỉ vài KB dùng để giới thiệu các máy với nhau, cộng phần nhận giọng nói.
- Có thể mỗi máy dùng 4G riêng, nhưng khi đó video đi qua 4G (tốn data, chậm hơn). Một số mạng di động chặn kết nối thẳng giữa 2 máy.

## 4. Điều khiển
- Chạm vào ảnh xem trước để **chọn/bỏ chọn** máy. Bấm **● QUAY / ■ DỪNG**. Mọi máy bắt đầu cùng lúc (sai lệch khoảng vài chục mili-giây).
- **⟲ Đổi cam**: đổi cam trước/sau của máy quay từ xa.
- **Giọng nói**: bấm 🎙 ở góc dưới. Mặc định phải nói **"máy ơi"** trước lệnh, để không bị bấm nhầm khi đang nói trong video. Đổi từ gọi trong ⚙ Cài đặt.
  - "máy ơi **quay**" → các máy đang chọn
  - "máy ơi **quay tất cả**" / "máy ơi **dừng tất cả**"
  - "máy ơi **dừng máy 2**" / "máy ơi **quay góc 1 và máy 3**"
  - "máy ơi **quay DJI**" / "máy ơi **dừng Sony**"
  - **Tên gọi riêng**: bấm **🎙 Tên gọi** trên ô máy, rồi nói tên, ví dụ "máy chính". Sau đó ra lệnh "máy ơi quay máy chính".

## 5. Video
- Video được gửi **dần trong lúc quay** (mỗi giây 1 mẩu) về máy điều khiển. Dừng quay xong chỉ cần chờ thêm một chút.
- Bị rớt kết nối thì máy quay giữ lại phần chưa gửi và **tự gửi tiếp** khi nối lại. **Không đóng app máy quay** khi ô còn ghi "chờ gửi".
- Trên máy điều khiển, mục **📥 Video đã nhận**: bấm **Lưu / Chia sẻ** → **Lưu video** để đưa vào app Ảnh.
- Nên quay mỗi đoạn **dưới 15 phút ở 1080p**, vì iPhone giữ video trong bộ nhớ app.

## 6. Máy quay Bluetooth (DJI, Sony, Insta360)
- Safari trên iPhone **không có Bluetooth cho web**. Tải app **Bluefy** (miễn phí trên App Store) và mở **link quản trị** bằng Bluefy. Trên Android thì dùng Chrome.
- Bấm **＋ Máy Bluetooth → 🔍 Tìm máy**: app tìm mọi máy đang bật Bluetooth, tự nhận ra DJI/Sony/Insta360. Chạm vào máy để nối (chỉ lần đầu; lần sau app tự nối lại nếu trình duyệt cho phép).
- **DJI Action 5 Pro**: lần đầu, bấm ĐỒNG Ý trên màn hình máy.
- **Sony ZV-1**: MENU → Bluetooth Rmt Ctrl: On → vào Pairing trên máy trước.
- **Insta360 X4**: thử nghiệm.
- **DJI Osmo Nano**: DJI chưa hỗ trợ.
- Video của các máy này vẫn nằm trên **thẻ nhớ** của máy. App chỉ bật/tắt quay.

## Giới hạn cần biết
- Máy quay phải **để màn hình sáng và mở app** (app tự giữ màn hình sáng). Khoá máy hoặc thoát ra ngoài là camera dừng. Đây là giới hạn của iPhone với app web.
- Mỗi phòng chỉ 1 máy điều khiển tại một lúc. Máy thứ 2 mở link quản trị sẽ phải chờ máy kia đóng app.
- Lần đầu mở app cần có mạng để tải app về.
