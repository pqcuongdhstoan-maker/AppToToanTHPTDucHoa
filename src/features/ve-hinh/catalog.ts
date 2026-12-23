export interface ToolItemDef {
  id: string;
  label: string;
  vi: string;
  hint: string;
  dividerBefore?: boolean;
  needsConfirmationNote?: string;
}

export interface ToolGroupDef {
  key: string;
  title: string;
  shortLabel: string;
  refs: number[];
  items: ToolItemDef[];
}

/**
 * Complete 14 tool groups (127 commands) strictly aligned with Danh-muc-menu.json
 * and the 15 reference screenshots (01-Toan-canh-va-di-chuyen.webp .. 15-OXY.webp).
 * Circle precedes Conic per screenshot 01.
 */
export const TOOL_GROUPS: ToolGroupDef[] = [
  {
    key: 'move',
    title: 'Di chuyển và vẽ tay',
    shortLabel: 'Move',
    refs: [1],
    items: [
      { id: 'move-01', label: 'Move', vi: 'Chọn và di chuyển', hint: 'Chọn hoặc kéo điểm, nhãn, hình vẽ hoặc xoay khối 3D' },
      { id: 'move-02', label: 'Move around Point', vi: 'Di chuyển quanh một điểm', hint: 'Chọn điểm tâm quay, sau đó kéo điểm tự do để quay quanh tâm' },
      { id: 'move-03', label: 'Freehand Shape', vi: 'Vẽ hình tự do', hint: 'Vẽ nét tự do để nhận dạng đoạn thẳng, tam giác, hình chữ nhật hoặc đường tròn' },
      { id: 'move-04', label: 'Pen', vi: 'Bút viết tay', hint: 'Nhấn giữ chuột hoặc ngón tay để vẽ nét bút tự do' },
    ],
  },
  {
    key: 'point',
    title: 'Điểm',
    shortLabel: 'Point',
    refs: [2],
    items: [
      { id: 'point-01', label: 'Point', vi: 'Điểm tự do', hint: 'Bấm lên vùng vẽ để đặt điểm tự do' },
      { id: 'point-02', label: 'Point on Object', vi: 'Điểm trên đối tượng', hint: 'Bấm lên đoạn thẳng, đường thẳng, đường tròn, conic hoặc đồ thị hàm số' },
      { id: 'point-03', label: 'Attach / Detach Point', vi: 'Gắn hoặc tách điểm', hint: 'Chọn điểm tự do rồi chọn đối tượng để gắn; chọn điểm đang gắn để tách thành điểm tự do' },
      { id: 'point-04', label: 'Intersect', vi: 'Lấy giao điểm', hint: 'Chọn lần lượt hai đối tượng để lấy giao điểm', dividerBefore: true },
      { id: 'point-05', label: 'Midpoint or Center', vi: 'Trung điểm hoặc tâm', hint: 'Chọn hai điểm, một đoạn thẳng, đường tròn hoặc đa giác để dựng trung điểm/tâm' },
      { id: 'point-06', label: 'Complex Number', vi: 'Số phức', hint: 'Bấm lên mặt phẳng phức để đặt số phức z = a + bi', dividerBefore: true },
      { id: 'point-07', label: 'Extremum', vi: 'Cực trị', hint: 'Bấm vào đồ thị hàm số để tìm và đánh dấu các điểm cực trị' },
      { id: 'point-08', label: 'Roots', vi: 'Nghiệm', hint: 'Bấm vào đồ thị hàm số để tìm và đánh dấu các giao điểm với trục hoành' },
    ],
  },
  {
    key: 'line',
    title: 'Đường thẳng, đoạn thẳng và vectơ',
    shortLabel: 'Line',
    refs: [3],
    items: [
      { id: 'line-01', label: 'Line', vi: 'Đường thẳng', hint: 'Chọn điểm thứ nhất, rồi chọn điểm thứ hai để vẽ đường thẳng' },
      { id: 'line-02', label: 'Segment', vi: 'Đoạn thẳng', hint: 'Chọn hai điểm đầu mút để dựng đoạn thẳng' },
      { id: 'line-03', label: 'Segment with Given Length', vi: 'Đoạn thẳng có độ dài cho trước', hint: 'Chọn điểm đầu rồi nhập độ dài dương (hoặc tên thanh trượt)' },
      { id: 'line-04', label: 'Ray', vi: 'Tia', hint: 'Chọn gốc tia rồi chọn điểm thứ hai xác định hướng tia', dividerBefore: true },
      { id: 'line-05', label: 'Polyline', vi: 'Đường gấp khúc', hint: 'Chọn các đỉnh liên tiếp, bấm lại đỉnh cuối hoặc nhấn Enter để kết thúc' },
      { id: 'line-06', label: 'Vector', vi: 'Vectơ', hint: 'Chọn điểm đầu rồi chọn điểm cuối của vectơ', dividerBefore: true },
      { id: 'line-07', label: 'Vector from Point', vi: 'Dựng vectơ từ một điểm', hint: 'Chọn điểm đặt rồi chọn vectơ mẫu để dựng vectơ bằng nhau' },
    ],
  },
  {
    key: 'construct',
    title: 'Đường đặc biệt và quỹ tích',
    shortLabel: 'Construct',
    refs: [4],
    items: [
      { id: 'construct-01', label: 'Perpendicular Line', vi: 'Đường vuông góc', hint: 'Chọn một điểm và một đường thẳng/đoạn thẳng/tia vuông góc' },
      { id: 'construct-02', label: 'Parallel Line', vi: 'Đường song song', hint: 'Chọn một điểm và một đường thẳng/đoạn thẳng/tia song song' },
      { id: 'construct-03', label: 'Perpendicular Bisector', vi: 'Đường trung trực', hint: 'Chọn hai điểm hoặc một đoạn thẳng để dựng đường trung trực' },
      { id: 'construct-04', label: 'Angle Bisector', vi: 'Đường phân giác', hint: 'Chọn ba điểm (đỉnh ở giữa) hoặc hai đường thẳng để dựng đường phân giác' },
      { id: 'construct-05', label: 'Tangents', vi: 'Tiếp tuyến', hint: 'Chọn điểm và đường tròn/conic/đồ thị hàm số để dựng tiếp tuyến', dividerBefore: true },
      { id: 'construct-06', label: 'Polar or Diameter Line', vi: 'Đường đối cực hoặc đường kính', hint: 'Chọn điểm (đường đối cực) hoặc đường thẳng (đường kính liên hợp) rồi chọn đường tròn/conic' },
      { id: 'construct-07', label: 'Best Fit Line', vi: 'Đường hồi quy tuyến tính', hint: 'Chọn từ 2 điểm trở lên rồi nhấn Enter (hoặc bấm nút Hoàn tất) để dựng đường hồi quy', dividerBefore: true },
      { id: 'construct-08', label: 'Locus', vi: 'Quỹ tích', hint: 'Chọn điểm phụ thuộc tạo quỹ tích trước, rồi chọn điểm chạy trên đối tượng (hoặc thanh trượt)', dividerBefore: true },
    ],
  },
  {
    key: 'polygon',
    title: 'Đa giác',
    shortLabel: 'Polygon',
    refs: [5],
    items: [
      { id: 'polygon-01', label: 'Polygon', vi: 'Đa giác', hint: 'Chọn lần lượt các đỉnh và bấm lại đỉnh đầu tiên để khép kín đa giác' },
      { id: 'polygon-02', label: 'Regular Polygon', vi: 'Đa giác đều', hint: 'Chọn hai đỉnh kề nhau rồi nhập số đỉnh n (n ≥ 3)' },
      { id: 'polygon-03', label: 'Rigid Polygon', vi: 'Đa giác cứng', hint: 'Chọn các đỉnh và khép kín; giữ nguyên hình dạng khi kéo hai đỉnh đầu' },
      { id: 'polygon-04', label: 'Vector Polygon', vi: 'Đa giác vectơ', hint: 'Chọn các đỉnh và khép kín; kéo đỉnh đầu để tịnh tiến cả đa giác', dividerBefore: true },
    ],
  },
  {
    key: 'circle',
    title: 'Đường tròn, cung và quạt tròn',
    shortLabel: 'Circle',
    refs: [7],
    items: [
      { id: 'circle-01', label: 'Circle with Center through Point', vi: 'Đường tròn biết tâm và một điểm', hint: 'Chọn tâm đường tròn rồi chọn một điểm trên đường tròn' },
      { id: 'circle-02', label: 'Circle with Center and Radius', vi: 'Đường tròn biết tâm và bán kính', hint: 'Chọn tâm rồi nhập bán kính dương (hoặc tên thanh trượt)' },
      { id: 'circle-03', label: 'Compass', vi: 'Compa', hint: 'Chọn đoạn thẳng (hoặc hai điểm) lấy bán kính, rồi chọn tâm đường tròn' },
      { id: 'circle-04', label: 'Circle through 3 Points', vi: 'Đường tròn qua ba điểm', hint: 'Chọn lần lượt ba điểm không thẳng hàng' },
      { id: 'circle-05', label: 'Semicircle through 2 Points', vi: 'Nửa đường tròn với hai đầu đường kính', hint: 'Chọn hai đầu đường kính để vẽ nửa đường tròn', dividerBefore: true },
      { id: 'circle-06', label: 'Circular Arc', vi: 'Cung tròn biết tâm và hai điểm xác định cung', hint: 'Chọn tâm, điểm bắt đầu cung, rồi điểm xác định hướng kết thúc cung' },
      { id: 'circle-07', label: 'Circumcircular Arc', vi: 'Cung tròn qua ba điểm', hint: 'Chọn lần lượt ba điểm trên cung tròn' },
      { id: 'circle-08', label: 'Circular Sector', vi: 'Hình quạt tròn biết tâm và hai điểm xác định cung', hint: 'Chọn tâm, điểm bắt đầu và điểm kết thúc hình quạt tròn', dividerBefore: true },
      { id: 'circle-09', label: 'Circumcircular Sector', vi: 'Hình quạt có cung đi qua ba điểm', hint: 'Chọn ba điểm xác định cung của hình quạt tròn' },
    ],
  },
  {
    key: 'conic',
    title: 'Đường conic',
    shortLabel: 'Conic',
    refs: [6],
    items: [
      { id: 'conic-01', label: 'Ellipse', vi: 'Elip', hint: 'Chọn hai tiêu điểm F1, F2 rồi chọn một điểm trên elip' },
      { id: 'conic-02', label: 'Hyperbola', vi: 'Hypebol', hint: 'Chọn hai tiêu điểm F1, F2 rồi chọn một điểm trên hypebol' },
      { id: 'conic-03', label: 'Parabola', vi: 'Parabol', hint: 'Chọn tiêu điểm và đường chuẩn để dựng parabol' },
      { id: 'conic-04', label: 'Conic through 5 Points', vi: 'Đường conic qua năm điểm', hint: 'Chọn năm điểm phân biệt để dựng đường conic đi qua', dividerBefore: true },
    ],
  },
  {
    key: 'measure',
    title: 'Đo đạc và khảo sát',
    shortLabel: 'Measure',
    refs: [8],
    items: [
      { id: 'measure-01', label: 'Angle', vi: 'Đo góc', hint: 'Chọn ba điểm (đỉnh ở giữa), hai đường thẳng hoặc một đa giác' },
      { id: 'measure-02', label: 'Angle with Given Size', vi: 'Dựng góc có số đo cho trước', hint: 'Chọn điểm trên cạnh đầu, chọn đỉnh rồi nhập số đo góc' },
      { id: 'measure-03', label: 'Distance or Length', vi: 'Khoảng cách hoặc độ dài', hint: 'Chọn hai điểm, một đoạn thẳng, một đường tròn hoặc một đa giác', dividerBefore: true },
      { id: 'measure-04', label: 'Area', vi: 'Diện tích', hint: 'Bấm vào đa giác, đường tròn hoặc elip để hiển thị diện tích' },
      { id: 'measure-05', label: 'Slope', vi: 'Hệ số góc', hint: 'Bấm vào đường thẳng, đoạn thẳng hoặc tia để đo hệ số góc' },
      { id: 'measure-06', label: 'List', vi: 'Tạo danh sách', hint: 'Chọn nhiều đối tượng rồi nhấn Enter để nhóm thành danh sách', dividerBefore: true },
      { id: 'measure-07', label: 'Relation', vi: 'Kiểm tra quan hệ', hint: 'Chọn hai đối tượng để kiểm tra quan hệ song song, vuông góc, bằng nhau...' },
      { id: 'measure-08', label: 'Function Inspector', vi: 'Khảo sát hàm số', hint: 'Bấm vào đồ thị hàm số để mở bảng giá trị, đạo hàm, cực trị và tích phân' },
    ],
  },
  {
    key: 'transform',
    title: 'Phép biến hình',
    shortLabel: 'Transform',
    refs: [9],
    items: [
      { id: 'transform-01', label: 'Reflect about Line', vi: 'Đối xứng qua đường thẳng', hint: 'Chọn đối tượng cần đối xứng trước, rồi chọn trục đối xứng' },
      { id: 'transform-02', label: 'Reflect about Point', vi: 'Đối xứng qua điểm', hint: 'Chọn đối tượng cần đối xứng trước, rồi chọn tâm đối xứng' },
      { id: 'transform-03', label: 'Reflect about Circle', vi: 'Nghịch đảo qua đường tròn', hint: 'Chọn đối tượng (điểm/đường/đường tròn) rồi chọn đường tròn nghịch đảo' },
      { id: 'transform-04', label: 'Rotate around Point', vi: 'Quay quanh điểm', hint: 'Chọn đối tượng, chọn tâm quay, rồi nhập góc quay (độ hoặc thanh trượt)' },
      { id: 'transform-05', label: 'Translate by Vector', vi: 'Tịnh tiến theo vectơ', hint: 'Chọn đối tượng cần tịnh tiến rồi chọn vectơ tịnh tiến' },
      { id: 'transform-06', label: 'Dilate from Point', vi: 'Vị tự', hint: 'Chọn đối tượng, chọn tâm vị tự, rồi nhập tỉ số vị tự k' },
    ],
  },
  {
    key: 'control',
    title: 'Điều khiển và chú thích',
    shortLabel: 'Control',
    refs: [10],
    items: [
      { id: 'control-01', label: 'Slider', vi: 'Thanh trượt', hint: 'Bấm lên vùng vẽ để tạo thanh trượt tham số động (ví dụ a, m, k)' },
      { id: 'control-02', label: 'Text', vi: 'Văn bản và công thức', hint: 'Bấm lên vùng vẽ để chèn chữ tiếng Việt, ký hiệu Hy Lạp hoặc công thức LaTeX' },
      { id: 'control-03', label: 'Image', vi: 'Chèn ảnh', hint: 'Bấm lên vùng vẽ để nạp bản sao ảnh (PNG/JPG/WebP) làm lớp nền tham chiếu' },
      { id: 'control-04', label: 'Button', vi: 'Nút bấm', hint: 'Bấm lên vùng vẽ để đặt nút điều khiển nội bộ an toàn (ẩn/hiện, chạy hoạt ảnh...)' },
      { id: 'control-05', label: 'Check Box', vi: 'Hộp kiểm', hint: 'Bấm lên vùng vẽ để tạo hộp kiểm bật/tắt hiển thị các đối tượng đã chọn' },
      { id: 'control-06', label: 'Input Box', vi: 'Ô nhập', hint: 'Bấm lên vùng vẽ để tạo ô nhập gắn với thanh trượt hoặc hàm số' },
    ],
  },
  {
    key: 'oxy',
    title: 'OXY • Tọa độ và tập hợp',
    shortLabel: 'OXY',
    refs: [15],
    items: [
      { id: 'oxy-01', label: 'DongTruc', vi: 'Dóng từ điểm xuống hai trục', hint: 'Chọn điểm để vẽ hai đường nét đứt dóng vuông góc xuống Ox và Oy kèm tọa độ' },
      { id: 'oxy-02', label: 'KyHieu', vi: 'Gắn ký hiệu', hint: 'Chọn đoạn thẳng (vạch bằng nhau) hoặc ba điểm (ký hiệu góc/vuông góc)' },
      { id: 'oxy-03', label: 'TrucOxy', vi: 'Dựng hệ trục Oxy', hint: 'Cấu hình và đặt hệ trục Oxy chuẩn đề thi THPT (phạm vi, bước chia, mũi tên, nhãn)' },
      { id: 'oxy-04', label: 'Hop', vi: 'Hợp các tập hợp', hint: 'Nhập hai khoảng/đoạn để tính và biểu diễn hợp trên trục số' },
      { id: 'oxy-05', label: 'PhanBu', vi: 'Phần bù theo tập nền', hint: 'Nhập tập nền và tập con để tính phần bù trên trục số' },
      { id: 'oxy-06', label: 'MuiT', vi: 'Đầu mũi tên', hint: 'Chọn hai điểm hoặc đoạn thẳng để gắn đầu mũi tên định hướng', needsConfirmationNote: 'Phương án thử: gắn đầu mũi tên trên đoạn/vectơ; cần xác nhận kiểu mũi tên gốc.' },
      { id: 'oxy-07', label: 'Giao', vi: 'Giao các tập hợp', hint: 'Nhập hai khoảng/đoạn (VD: (-∞,2] và (1,+∞) → (1,2]) để biểu diễn giao trên trục số' },
      { id: 'oxy-08', label: 'Quay', vi: 'Quay quanh tâm', hint: 'Chọn đối tượng, chọn tâm quay, rồi nhập góc quay' },
      { id: 'oxy-09', label: 'TrucSo', vi: 'Trục số', hint: 'Bấm lên vùng vẽ để đặt trục số thực có mũi tên và vạch chia' },
      { id: 'oxy-10', label: 'mien', vi: 'Tô miền', hint: 'Chọn đa giác hoặc nhập hàm số và đoạn [a, b] để tô/gạch chéo miền hình phẳng' },
      { id: 'oxy-11', label: 'BXD', vi: 'Biểu diễn tập xác định', hint: 'Nhập tập xác định / miền nghiệm trên trục số (gạch phần loại, giữ phần nhận)', needsConfirmationNote: 'Phương án thử: biểu diễn tập xác định trên trục số; có thể đổi sang bảng xét dấu nếu cần.' },
      { id: 'oxy-12', label: 'DauXD', vi: 'Đánh dấu đầu mút', hint: 'Bấm lên trục số để đặt ký hiệu ngoặc (, ), [, ], chấm rỗng ○, chấm đặc ● hoặc //', needsConfirmationNote: 'Phương án thử: đặt ký hiệu đầu mút ngoặc/chấm rỗng-đặc trên trục số.' },
      { id: 'oxy-13', label: 'SoHoanh', vi: 'Số trên trục hoành', hint: 'Bấm gần trục Ox để ghi nhãn số tọa độ trên trục hoành' },
      { id: 'oxy-14', label: 'SoTung', vi: 'Số trên trục tung', hint: 'Bấm gần trục Oy để ghi nhãn số tọa độ trên trục tung' },
      { id: 'oxy-15', label: 'TickHoanh', vi: 'Vạch chia trục hoành', hint: 'Bấm lên trục Ox để thêm vạch chia chính xác' },
      { id: 'oxy-16', label: 'TickTung', vi: 'Vạch chia trục tung', hint: 'Bấm lên trục Oy để thêm vạch chia chính xác' },
      { id: 'oxy-17', label: 'H.MuiTen', vi: 'Vẽ mũi tên', hint: 'Chọn điểm đầu và điểm cuối để vẽ mũi tên chỉ hướng', needsConfirmationNote: 'Phương án thử: vẽ đoạn thẳng có đầu mũi tên (phân biệt với MuiT về kiểu đầu).' },
    ],
  },
  {
    key: 'plane',
    title: '2D • Hình học phẳng',
    shortLabel: '2D',
    refs: [13, 14],
    items: [
      { id: 'plane-01', label: 'DauGoc', vi: 'Đánh dấu góc', hint: 'Chọn 3 điểm (đỉnh ở giữa) để vẽ dấu cung góc (1 cung, 2 cung hoặc góc vuông)' },
      { id: 'plane-02', label: 'H.CungElip', vi: 'Cung elip', hint: 'Chọn tâm, điểm trục ngang và điểm trục dọc để vẽ cung elip (chỉnh góc đầu/cuối trong thuộc tính)' },
      { id: 'plane-03', label: 'H.CungTron', vi: 'Cung tròn', hint: 'Chọn tâm, điểm đầu và điểm cuối để vẽ cung tròn phẳng' },
      { id: 'plane-04', label: 'H.ElipQuaBaDiem', vi: 'Dựng elip bằng ba điểm điều khiển', hint: 'Chọn 2 tiêu điểm F1, F2 và 1 điểm P trên elip (kiểm tra PF1 + PF2 > F1F2)', needsConfirmationNote: 'Quy ước toán học: dùng 2 tiêu điểm + 1 điểm trên elip (vì 3 điểm tùy ý không xác định duy nhất một elip).' },
      { id: 'plane-05', label: 'H.ElipNua', vi: 'Nửa elip', hint: 'Chọn tâm, điểm bán trục ngang và điểm bán trục dọc để vẽ nửa elip' },
      { id: 'plane-06', label: 'H.Thang', vi: 'Hình thang', hint: 'Chọn hai đỉnh đáy A, B rồi chọn đỉnh trên D để dựng hình thang ABCD (AB // CD)' },
      { id: 'plane-07', label: 'H.ThangCan', vi: 'Hình thang cân', hint: 'Chọn hai đỉnh đáy A, B rồi chọn đỉnh trên D để dựng hình thang cân' },
      { id: 'plane-08', label: 'H.ThangVuong', vi: 'Hình thang vuông', hint: 'Chọn hai đỉnh đáy A, B rồi chọn điểm xác định chiều cao để dựng hình thang vuông tại A, D' },
      { id: 'plane-09', label: 'H.Thoi', vi: 'Hình thoi', hint: 'Chọn hai đỉnh kề A, B (4 cạnh luôn bằng nhau khi kéo)' },
      { id: 'plane-10', label: 'H.Vuong', vi: 'Hình vuông', hint: 'Chọn hai đỉnh kề A, B để dựng hình vuông ABCD (4 cạnh bằng nhau, 4 góc vuông)' },
      { id: 'plane-11', label: 'DuongTronNgoai', vi: 'Đường tròn ngoại tiếp', hint: 'Chọn 3 đỉnh tam giác A, B, C (hoặc đa giác tam giác) để dựng đường tròn ngoại tiếp và tâm O' },
      { id: 'plane-12', label: 'DuongTronNoi', vi: 'Đường tròn nội tiếp', hint: 'Chọn 3 đỉnh tam giác A, B, C để dựng đường tròn nội tiếp tiếp xúc ba cạnh và tâm I' },
      { id: 'plane-13', label: 'DuongTronBangTiep', vi: 'Đường tròn bàng tiếp', hint: 'Chọn đỉnh đối diện A trước, rồi chọn B và C để dựng đường tròn bàng tiếp góc A' },
      { id: 'plane-14', label: 'BinhHanh', vi: 'Hình bình hành', hint: 'Chọn 3 đỉnh A, B, C để tự động dựng đỉnh thứ 4 sao cho ABCD là hình bình hành' },
      { id: 'plane-15', label: 'HinhElip', vi: 'Elip', hint: 'Chọn tâm, điểm trục ngang và điểm trục dọc để vẽ elip chuẩn' },
      { id: 'plane-16', label: 'HinhelipV', vi: 'Elip có trục lớn thẳng đứng', hint: 'Chọn tâm, điểm trục đứng và điểm trục ngang để vẽ elip trục lớn thẳng đứng', needsConfirmationNote: 'Phương án thử: elip có trục lớn dọc (b > a); cần xác nhận nếu bản gốc có thêm trục đối xứng.' },
      { id: 'plane-17', label: 'NuaelipV', vi: 'Nửa elip có trục lớn thẳng đứng', hint: 'Chọn tâm, điểm trục đứng và điểm trục ngang để vẽ nửa elip trục đứng', needsConfirmationNote: 'Phương án thử: nửa elip trục đứng (nửa phải/trái tùy chọn).' },
      { id: 'plane-18', label: 'TiepTchung', vi: 'Tiếp tuyến chung', hint: 'Chọn hai đường tròn để dựng tất cả các tiếp tuyến chung (ngoài và trong)' },
      { id: 'plane-19', label: 'H.ChuNhat', vi: 'Hình chữ nhật', hint: 'Chọn hai đỉnh cạnh đáy A, B rồi chọn điểm xác định chiều rộng' },
    ],
  },
  {
    key: 'solid',
    title: '3D • Hình học không gian',
    shortLabel: '3D',
    refs: [11],
    items: [
      { id: 'solid-01', label: 'H.ChopTuGiac', vi: 'Hình chóp tứ giác', hint: 'Bấm lên vùng vẽ để đặt hình chóp tứ giác S.ABCD xoay được 3D, tự động nét đứt cạnh khuất' },
      { id: 'solid-02', label: 'GocV', vi: 'Dấu góc vuông', hint: 'Chọn 3 điểm (hoặc 3 đỉnh khối 3D, đỉnh góc vuông ở giữa) để vẽ ký hiệu góc vuông phối cảnh', needsConfirmationNote: 'Phương án thử: vẽ ký hiệu góc vuông theo phép chiếu song song 3D (hoặc vuông góc 2D).' },
      { id: 'solid-03', label: 'H.Cau', vi: 'Hình cầu', hint: 'Bấm lên vùng vẽ để đặt hình cầu có đường tròn lớn xích đạo nét liền trước / nét đứt sau' },
      { id: 'solid-04', label: 'H.ChopBH', vi: 'Hình chóp có đáy là hình bình hành', hint: 'Bấm lên vùng vẽ để đặt hình chóp S.ABCD đáy hình bình hành (hỗ trợ SA ⊥ đáy & dấu góc vuông)', needsConfirmationNote: 'Phương án thử: chóp S.ABCD đáy hình bình hành, mặc định bật tùy chọn SA ⊥ (ABCD).' },
      { id: 'solid-05', label: 'H.ChopTamGiac', vi: 'Hình chóp tam giác', hint: 'Bấm lên vùng vẽ để đặt hình chóp tam giác (tứ diện) S.ABC xoay được 3D' },
      { id: 'solid-06', label: 'H.HinhHop', vi: 'Hình hộp', hint: 'Bấm lên vùng vẽ để đặt hình hộp ABCD.A\'B\'C\'D\' xoay được 3D' },
      { id: 'solid-07', label: 'H.LangTruTamGiac', vi: 'Lăng trụ tam giác', hint: 'Bấm lên vùng vẽ để đặt lăng trụ tam giác ABC.A\'B\'C\' xoay được 3D' },
      { id: 'solid-08', label: 'H.LangTruTuGiac', vi: 'Lăng trụ tứ giác', hint: 'Bấm lên vùng vẽ để đặt lăng trụ tứ giác ABCD.A\'B\'C\'D\' xoay được 3D' },
      { id: 'solid-09', label: 'H.Non', vi: 'Hình nón', hint: 'Bấm lên vùng vẽ để đặt hình nón đỉnh S, đáy elip phối cảnh, trục SO nét đứt' },
      { id: 'solid-10', label: 'H.Tru', vi: 'Hình trụ', hint: 'Bấm lên vùng vẽ để đặt hình trụ tròn xoay có hai đáy elip và trục OO\' nét đứt' },
      { id: 'solid-11', label: 'H.TruNghieng', vi: 'Hình trụ nghiêng', hint: 'Bấm lên vùng vẽ để đặt hình trụ có trục nghiêng theo góc tùy chỉnh', needsConfirmationNote: 'Phương án thử: hình trụ có trục xoay nghiêng (hai đáy vuông góc trục).' },
      { id: 'solid-12', label: 'H.TruXien', vi: 'Hình trụ xiên', hint: 'Bấm lên vùng vẽ để đặt hình trụ xiên có hai đáy song song nằm ngang bị trượt lệch', needsConfirmationNote: 'Phương án thử: hình trụ xiên (đáy nằm ngang, đường sinh xiên so với đáy).' },
      { id: 'solid-13', label: 'NetDut', vi: 'Nét đứt', hint: 'Bấm vào bất kỳ cạnh/đoạn/cung nào (2D hoặc 3D) để chuyển nhanh nét liền ↔ nét đứt' },
    ],
  },
  {
    key: 'diagram',
    title: 'S.Đồ • Sơ đồ và sơ đồ cây',
    shortLabel: 'S.Đồ',
    refs: [12],
    items: [
      { id: 'diagram-01', label: 'KhungDoi', vi: 'Khung đôi', hint: 'Bấm lên vùng vẽ để đặt khung chữ viền đôi (nhóm 1)' },
      { id: 'diagram-02', label: 'KhungNoi', vi: 'Khung nối', hint: 'Bấm lên vùng vẽ để đặt khung nổi có bóng đổ và điểm nối (nhóm 1)' },
      { id: 'diagram-03', label: 'KhungOval', vi: 'Khung ôvan', hint: 'Bấm lên vùng vẽ để đặt khung bo tròn ôvan (nhóm 1)' },
      { id: 'diagram-04', label: 'KhungVuong', vi: 'Khung vuông', hint: 'Bấm lên vùng vẽ để đặt khung hình chữ nhật viền đơn (nhóm 1)' },
      { id: 'diagram-05', label: 'KhungDoi', vi: 'Khung đôi', hint: 'Bấm lên vùng vẽ để đặt khung viền đôi (lượt 2 trong ảnh 12)', needsConfirmationNote: 'Ảnh 12 lặp lại 4 tên khung hai lượt; tạm dựng kiểu khung nét đậm/màu đỏ để phân biệt, cần xác nhận mục đích gốc.' },
      { id: 'diagram-06', label: 'KhungNoi', vi: 'Khung nối', hint: 'Bấm lên vùng vẽ để đặt khung nổi (lượt 2 trong ảnh 12)', needsConfirmationNote: 'Lượt 2 của KhungNoi trong ảnh 12; giữ mã nội bộ riêng diagram-06.' },
      { id: 'diagram-07', label: 'KhungOval', vi: 'Khung ôvan', hint: 'Bấm lên vùng vẽ để đặt khung ôvan (lượt 2 trong ảnh 12)', needsConfirmationNote: 'Lượt 2 của KhungOval trong ảnh 12; giữ mã nội bộ riêng diagram-07.' },
      { id: 'diagram-08', label: 'KhungVuong', vi: 'Khung vuông', hint: 'Bấm lên vùng vẽ để đặt khung vuông (lượt 2 trong ảnh 12)', needsConfirmationNote: 'Lượt 2 của KhungVuong trong ảnh 12; giữ mã nội bộ riêng diagram-08.' },
      { id: 'diagram-09', label: 'Nhanh2', vi: 'Hai nhánh', hint: 'Bấm vào một khung (hoặc vùng trống) để tạo 2 nhánh phân chia kèm nhãn xác suất/chữ' },
      { id: 'diagram-10', label: 'Nhanh3', vi: 'Ba nhánh', hint: 'Bấm vào một khung (hoặc vùng trống) để tạo 3 nhánh phân chia kèm nhãn xác suất/chữ' },
      { id: 'diagram-11', label: 'NhanhNgang2', vi: 'Hai nhánh ngang', hint: 'Bấm vào khung (hoặc vùng trống) để tạo 2 nhánh gấp khúc ngang' },
      { id: 'diagram-12', label: 'NhanhNgang3', vi: 'Ba nhánh ngang', hint: 'Bấm vào khung (hoặc vùng trống) để tạo 3 nhánh gấp khúc ngang' },
      { id: 'diagram-13', label: 'NhanhNgang4', vi: 'Bốn nhánh ngang', hint: 'Bấm vào khung (hoặc vùng trống) để tạo 4 nhánh gấp khúc ngang' },
      { id: 'diagram-14', label: 'NhanhNgang5', vi: 'Năm nhánh ngang', hint: 'Bấm vào khung (hoặc vùng trống) để tạo 5 nhánh gấp khúc ngang' },
    ],
  },
];

export interface ViewToolItemDef {
  id: 'view-pan' | 'view-zoom-in' | 'view-zoom-out' | 'view-show-hide' | 'view-label' | 'view-delete';
  label: string;
  vi: string;
  hint: string;
}

export const VIEW_TOOLS: ViewToolItemDef[] = [
  { id: 'view-pan', label: 'Move Graphics View', vi: 'Di chuyển vùng vẽ', hint: 'Kéo mặt phẳng để dịch chuyển hệ trục tọa độ' },
  { id: 'view-zoom-in', label: 'Zoom In', vi: 'Phóng to', hint: 'Bấm lên vùng vẽ để phóng to tại vị trí con trỏ' },
  { id: 'view-zoom-out', label: 'Zoom Out', vi: 'Thu nhỏ', hint: 'Bấm lên vùng vẽ để thu nhỏ tại vị trí con trỏ' },
  { id: 'view-show-hide', label: 'Show / Hide Object', vi: 'Ẩn / hiện đối tượng', hint: 'Bấm vào đối tượng để ẩn hoặc hiện' },
  { id: 'view-label', label: 'Show / Hide Label', vi: 'Ẩn / hiện nhãn', hint: 'Bấm vào đối tượng để bật/tắt nhãn tên' },
  { id: 'view-delete', label: 'Delete', vi: 'Xóa đối tượng', hint: 'Bấm vào đối tượng để xóa (cảnh báo nếu có đối tượng phụ thuộc)' },
];

export const ALL_TOOL_ITEMS: ToolItemDef[] = TOOL_GROUPS.flatMap((g) => g.items);

export function findToolById(toolId: string): ToolItemDef | undefined {
  return ALL_TOOL_ITEMS.find((t) => t.id === toolId);
}

export function findGroupByToolId(toolId: string): ToolGroupDef | undefined {
  return TOOL_GROUPS.find((g) => g.items.some((t) => t.id === toolId));
}

/**
 * Unopened icons visible in screenshot 01 without accompanying dropdown screenshots.
 * Per requirements section 3, we DO NOT create fake placeholder buttons or copy third-party logos;
 * we record them explicitly here for teacher confirmation.
 */
export const UNOPENED_ICONS_TO_CONFIRM = [
  { name: 'Biểu tượng tam giác đỏ đặc (sau nhóm Điều khiển)', note: 'Không có ảnh mở menu trong 15 ảnh mẫu.' },
  { name: 'Biểu tượng "B.Hình" (bên trái OXY)', note: 'Không có ảnh mở menu trong 15 ảnh mẫu.' },
  { name: 'Biểu tượng máy tính cầm tay (giữa 2D và 3D)', note: 'Không có ảnh mở menu; không sao chép logo bên thứ ba.' },
  { name: 'Biểu tượng huy hiệu hoa sen (sau nút 4 mũi tên)', note: 'Không có ảnh mở menu; không sao chép logo bên thứ ba.' },
  { name: 'Biểu tượng chữ π màu cam (ngoài cùng bên phải)', note: 'Không có ảnh mở menu trong 15 ảnh mẫu.' },
];
