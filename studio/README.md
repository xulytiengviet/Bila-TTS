# Bila-TTS Studio

Studio chạy mô hình VieNeu v3 Nano đã huấn luyện ngay trong trình duyệt. Người dùng có thể đọc chính tả, sửa văn bản CVNSS4.0, chọn cách đọc của mã đa nghĩa và nghe một câu mới bằng giọng tham chiếu hoặc giọng có sẵn.

[Mở Bila-TTS Studio trên GitHub Pages](https://xulytiengviet.github.io/Bila-TTS/)

## Dùng thử

1. **Nói ra chữ.** Chọn **Ghi lời nói**, cấp quyền micro và nói tiếng Việt. Văn bản nhận dạng được mã hóa bằng bộ quy tắc CVNSS4.0. Bấm **Sao chép** để lấy kết quả. Nhãn hỗ trợ trên trang phản ánh khả năng của trình duyệt.
2. **Tổng hợp bằng giọng mẫu.** Chọn **3 giây đầu**, **5 giây đầu**, **8 giây đầu**, **10 giây đầu** hoặc **Toàn đoạn**. Ghi âm, chọn tệp, hoặc dùng bản ghi VieNeu có sẵn. Bấm **Tạo giọng từ mẫu**, nhập câu mới rồi bấm **Tổng hợp bằng giọng mẫu**. Nút **Tải WAV** xuất PCM mono 16-bit, 24 kHz. Để đối chiếu nhanh, trang có nút nghe mẫu gốc và một kết quả đã tạo từ 3 giây đầu của mẫu đó.
3. **Giọng có sẵn.** Nhập Quốc ngữ hoặc CVNSS4.0, chọn một giọng hệ thống rồi nhấn **Đọc bằng giọng trình duyệt**. **Trình phát giọng đọc** ngay dưới nút hiện tên giọng và câu đang phát qua loa. Dùng **Tạm dừng**, **Tiếp tục**, **Dừng** hoặc **Nghe lại**. Nghe lại giữ đúng câu và giọng của lần đọc đó. Danh sách còn có 11 giọng VieNeu. Chọn một giọng rồi nhấn **Đọc bằng giọng VieNeu** để nghe và tải WAV. Nếu trình duyệt yêu cầu thao tác để phát âm thanh, nhấn **Phát** trên thanh âm thanh.

Nhóm **Google · Tiếng Việt** liệt kê năm giọng Natural theo số của Google. Số 1, 2 và 4 lần lượt là Nữ 1, Nữ 2 và Nữ 3. Số 3 và 5 là Nam 1 và Nam 2. Các giọng Google tiếng Việt khác cũng xuất hiện khi trình duyệt cung cấp. Chọn một giọng đang khả dụng rồi bấm **Nghe thử giọng** hoặc **Đọc bằng giọng trình duyệt**. **Cập nhật danh sách** quét lại thiết bị sau khi thêm gói tiếng Việt. [Danh mục Readium](https://readium.org/speech/json/vi.json)

Nếu một giọng ghi **chưa có trên trang**, mở **Giọng tiếng Việt trong Chế độ đọc Chrome → Mở bản đọc tiếng Việt**. Thẻ mới chứa văn bản Quốc ngữ tương ứng với cách đọc CVNSS4.0 đã chọn. Trong Chrome trên máy tính, nhấp chuột phải vào đoạn văn, chọn **Mở trong chế độ đọc**, rồi chọn giọng tiếng Việt mà Chrome hiển thị ở đó. [Hướng dẫn Chế độ đọc của Google](https://support.google.com/chrome/answer/14218344?hl=vi&co=GENIE.Platform%3DDesktop)

Trích giọng và tổng hợp chạy trong Web Worker. Hồ sơ tham chiếu nằm trong bộ nhớ của phiên. Nút **Xóa giọng mẫu** giải phóng hồ sơ và bộ đệm âm thanh của ứng dụng. Chức năng đọc chính tả sử dụng Web Speech API, có thể gửi âm thanh tới dịch vụ của nhà cung cấp trình duyệt. Micro yêu cầu HTTPS hoặc localhost.

## CVNSS4.0 đi vào mô hình như thế nào

| Thành phần | Đường xử lý |
| --- | --- |
| Chữ | Nhận trực tiếp CVNSS4.0. Nhánh nhập Quốc ngữ và kết quả vi-VN ASR lấy mã cùng chỉ số biến thể từ bảng biên dịch bằng converter 5.0.0-audit-safe. Với chữ ngoài bảng, ứng dụng có thể tải bản converter gốc ghim SHA-256 để chuyển chữ. |
| Âm vị | Worker tra âm vị bằng khóa CVNSS4.0 và chỉ số biến thể. Từ điển SEA-G2P cung cấp cách đọc. Bộ mã hóa văn bản VieNeu nhận đúng ID âm vị đã dùng khi huấn luyện. Nhánh đọc bằng giọng hệ thống phục hồi chữ Quốc ngữ để gọi API hệ điều hành. |
| Tam phân và vòng | Toàn bộ văn bản CVNSS4.0 qua UTF-8. Mỗi byte thành hai chữ số Base27, chữ số lớn trước. Mỗi chữ số mang ba trit cân bằng theo quy ước của kientrucvong. Pha của ký hiệu thứ i là i mod 4. Worker kiểm pha CRT khi giải gói rồi mới tra âm vị. |
| Âm thanh tham chiếu | Mono 16 kHz cho fbank Kaldi 80 kênh, chuẩn hóa trung bình và lấy x-vector 192 chiều. Nhánh phong cách dùng tối đa 5 giây đầu ở 24 kHz cho codec và reference encoder, trả 50 × 256 giá trị. |
| Phát âm | Bộ mã hóa văn bản, bộ dự báo thời lượng, 8 bước Euler với sway −1 và CFG 3, rồi codec decoder 24 kHz. Trọng số ONNX và đặc trưng âm học giữ độ chính xác gốc. |

Ví dụ, “Hôm nay trời đẹp.” mã hóa thành **Homy nay troik depr.**, tra được chuỗi **hˈom nˈaj tʃˈəː2j ɗˈɛ6p.**. Với mã **ed**, converter chọn **ề** làm cách đọc mặc định và giữ ứng viên **oet**. Nếu người dùng chọn một dạng thiếu âm vị, Studio hiển thị mã cần sửa và dừng tổng hợp câu đó.

Bảng hiện có **23.535 khóa CVNSS4.0**, gồm các khóa cấu trúc B27-G2P và các khóa phát sinh khi mã hóa từ điển SEA. Có 20.209 khóa với âm vị cho dạng chính tắc và 20.805 khóa có ít nhất một cách đọc. Đây là số đếm của bảng đóng gói. Mục từ ngoài bảng, tên riêng và mã trộn ngoại ngữ cần kiểm tra riêng. Dấu câu định nhịp và chia câu. Chữ số 0–9 đọc từng chữ số.

## Chạy cục bộ

Cần Node.js 22+, Rust với đích wasm32-unknown-unknown và Go 1.22+. Các lệnh sau chạy từ thư mục studio. Windows PowerShell và Linux dùng cùng các lệnh.

```sh
rustup target add wasm32-unknown-unknown
npm ci
npm run build
go run ./cmd/serve
```

Mở **http://127.0.0.1:4173/**. Bản build tĩnh nằm trong `dist/`, có thể đặt dưới một đường dẫn con trên máy chủ HTTPS. Mỗi lần đầu trích giọng tải 95.500.985 byte đồ thị. Lần đầu tổng hợp tải thêm 281.700.111 byte. Trình duyệt kiểm SHA-256, dùng Cache Storage nếu đủ dung lượng, và chỉ nạp các đồ thị khi cần. Giọng VieNeu có sẵn chỉ cần nhóm đồ thị tổng hợp.

Để chuẩn bị trọng số cục bộ và tái sử dụng qua LAN hoặc khi ngắt Internet, chạy trên máy cần phục vụ.

```sh
go run ./cmd/serve -models ./model-cache -download
```

Mở **http://127.0.0.1:4173/?models=local**. Sau lần đầu, có thể bỏ cờ `-download`. Go phục vụ ứng dụng cùng các tệp trọng số. Quá trình suy luận vẫn chạy trên trình duyệt của người nghe. Chức năng đọc chính tả phụ thuộc dịch vụ của trình duyệt.

## Kiểm chứng

```sh
npm run build
npm test
cargo test --manifest-path rust/Cargo.toml --locked
go test ./...
node scripts/smoke-model.mjs ./model-cache ./audio-test
```

Lệnh cuối dùng FFmpeg để đọc bản ghi thử nghiệm có sẵn trong kho. Nó chạy cùng thư viện ONNX Runtime Web/WASM, module DSP Rust và vòng suy luận TypeScript như trang thật. Hai bản ghi khác nhau được cắt đúng 3 giây và dùng để đọc cùng một câu, cùng seed. Ca thử 30 giây lặp bản ghi để kiểm tra giới hạn chiều dài. Đọc kết quả số trong [wasm-smoke.json](tests/wasm-smoke.json) và nghe [WAV đối chứng](data/example-output.wav).

| Phép thử trên Chrome, một lần chạy | Kết quả |
| --- | --- |
| Chọn 3 giây đầu của bản ghi VieNeu, tạo hồ sơ | 7,63 giây |
| Tổng hợp câu mới **Homy nay troik depr.** | 11,96 giây, xuất WAV 24 kHz dài 1,07 giây |
| Nhập trực tiếp CVNSS4.0, chọn giọng VieNeu Minh Quân | Xuất WAV 24 kHz dài 1,48 giây |
| Đọc chính tả và giọng hệ điều hành | Cần thử với micro và giọng cài đặt trên thiết bị thực |

Trên hai bản ghi A và B, cùng câu và cùng seed, bộ mã hóa người nói VieNeu đo cosine sau khi tổng hợp. Giọng A đạt 0,6259 với mẫu A và 0,2985 với mẫu B. Giọng B đạt 0,7239 với mẫu B và 0,3849 với mẫu A. Phép thử dùng chính bộ mã hóa của mô hình và hai đoạn âm thanh ngắn.

Giá trị trên giao diện bao gồm khởi tạo và tải tài nguyên của phiên thử. Cần đánh giá nghe mù đa người nói để định lượng độ giống giọng.

## Tái tạo bảng phát âm

```sh
node scripts/compile-lexicon.mjs /path/converter.js /path/sea_g2p.bin /path/registry-v1.tsv data/cvss.tsv
```

Trình biên dịch kiểm digest của cả ba đầu vào. Kho giữ bảng dữ liệu đầu ra. Bản converter 5.0.0-audit-safe có điều khoản sở hữu riêng. Các đường dẫn nguồn, commit và thông tin bản quyền có trong [NOTICE.md](NOTICE.md). Bản Python lịch sử ở các thư mục gốc cung cấp tài liệu đối chiếu cho việc chuyển thể.
