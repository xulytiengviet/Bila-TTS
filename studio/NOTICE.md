# Nguồn và quyền sử dụng

VieNeu-TTS của Phạm Nguyễn Ngọc Bảo cung cấp thuật toán trích giọng, lấy mẫu Euler/CFG, đồ thị và dữ liệu mẫu. Phần TypeScript trong src/nano.ts và Rust trong rust/src/lib.rs là bản chuyển thể cho trình duyệt từ src/vieneu/v3nano.py và speaker/audio_utils.py tại commit a37952907cd2e30e4105faee9f2c2abd22e9f5c2. Bộ trọng số VieNeu v3 Nano và các hằng số có giấy phép Apache-2.0. Mô hình được tải nguyên bản theo mã SHA-256 trong data/model.json.

https://github.com/pnnbao97/VieNeu-TTS/tree/a37952907cd2e30e4105faee9f2c2abd22e9f5c2
https://huggingface.co/pnnbao-ump/VieNeu-TTS-v3-Nano/tree/aba295eb96a6fa6003ebe417cc1f2802a7adc1dc

SEA-G2P của Phạm Nguyễn Ngọc Bảo, Apache-2.0, cung cấp các phiên âm tiếng Việt. Bảng data/cvss.tsv lập chỉ mục theo CVNSS4.0, mang theo biến thể phát âm và lựa chọn chính tắc. Ba trường sau mỗi dạng chữ là cách viết Quốc ngữ, âm vị SEA và cờ cho biết cách viết có mã hóa về đúng khóa ấy. Giá trị âm vị rỗng biểu thị thiếu bằng chứng từ từ điển. Dữ liệu cấu trúc B27-G2P và kiến trúc vòng của Long Ngo sử dụng MIT. Giấy phép của SEA áp dụng cho các mục từ phát âm được trích.

https://github.com/pnnbao97/sea-g2p/tree/b98ca19a1365662d70b06bf4e85dd97256629f65
https://github.com/xulytiengviet/B27-G2P/tree/41c727e6f26df0cf50de259ace1e0553fe2646f5
https://github.com/xulytiengviet/kientrucvong/tree/7ddaa72696f0a032593f3d796bfac44f85a53c4e

CVNSS4.0 do Trần Tư Bình và Kiều Trường Lâm xây dựng. Bộ chuyển đổi 5.0.0-audit-safe do Dai-Long Ngo-Hoàng (Long Ngo) cung cấp theo điều khoản riêng. Bản phát hành chỉ chứa bảng kết quả. Người có bản converter có thể truyền đường dẫn cục bộ cho scripts/compile-lexicon.mjs.

ONNX Runtime Web của Microsoft sử dụng MIT. Xem licenses/ONNX-Runtime.txt và LICENSE ở thư mục gốc cho Apache-2.0. Các phần chuyển thể của Bila Studio sử dụng Apache-2.0. Giấy phép của từng thành phần được ghi ở trên.

Tên, số thứ tự, nhãn nam/nữ và mã Android của năm giọng Google tiếng Việt được đối chiếu với danh mục Readium Speech của Readium Foundation (BSD-3-Clause). Giấy phép đi kèm trong licenses/Readium-BSD.txt và data/Readium-BSD.txt của bản web. Chrome hoặc hệ điều hành cung cấp bộ tổng hợp cho giọng đã chọn.

https://github.com/readium/speech/blob/98e6eb4148e15efb82a41d55d1317c3b607be42b/json/vi.json
