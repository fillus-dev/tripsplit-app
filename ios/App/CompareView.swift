import SwiftUI
import TripSplitCore

/// The photo with one line marked, and under it what was read there. A person corrects it while looking at the paper.
struct CompareView: View {
    @Environment(\.dismiss) private var dismiss
    let book: any Book
    let trip: Int
    @Binding var draft: BillDraft
    /// The item to look at. Nil shows only the photo.
    @State var id: UUID?
    @State private var photos: [Data] = []
    @State private var page = 0
    @State private var image: UIImage?

    private var at: Int? { draft.items.firstIndex { $0.id == id } }

    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                VStack(alignment: .leading, spacing: 0) {
                    Text(t("Compare with the photo", "เทียบกับรูป", "Sammenlign med bildet")).font(.display(20)).lineLimit(1).minimumScaleFactor(0.7).accessibilityAddTraits(.isHeader)
                    if let i = at { let at = i + 1; Text(t("Line \(at) of \(draft.items.count)", "รายการที่ \(at) จาก \(draft.items.count)", "Linje \(at) av \(draft.items.count)")).font(.subheadline).foregroundStyle(Theme.ink3) }
                }
                Spacer(minLength: 0)
                RoundButton(icon: "xmark", label: t("Close", "ปิด", "Lukk")) { dismiss() }
            }.padding(.horizontal, 16).padding(.vertical, 10)
            ZStack(alignment: .bottom) {
                Theme.line2
                if let image { ZoomPhoto(image: image, spot: spot).accessibilityLabel(t("Photo of the receipt", "รูปบิล", "Bilde av kvitteringen")) }
                if photos.count > 1 {
                    HStack(spacing: 8) { ForEach(photos.indices, id: \.self) { i in Chip(text: "\(i + 1)", on: page == i) { page = i } lead: { Image(systemName: "photo") } } }.padding(10)
                }
            }.clipped()
            if let i = at { panel(i) }
        }
        .foregroundStyle(Theme.ink).background(Theme.bg.ignoresSafeArea())
        .task {
            var all: [Data] = []
            for id in draft.keptPhotos { if let data = try? await book.photo(id, trip: trip) { all.append(data) } }
            photos = all + draft.newPhotos
            turn()
            await show()
        }
        .onChange(of: id) { turn() }
        .onChange(of: page) { Task { await show() } }
    }

    private var spot: ReceiptSpot? {
        guard let i = at, let s = draft.items[i].spot, photos.indices.contains(page), draft.items[i].photo == photos[page] else { return nil }
        return s
    }
    /// To the photo that shows the item.
    private func turn() { if let i = at, let p = draft.items[i].photo, let n = photos.firstIndex(of: p) { page = n } }
    private func show() async { if photos.indices.contains(page) { image = UIImage(data: photos[page]) } }

    private func panel(_ i: Int) -> some View {
        let item = draft.items[i], last = i + 1 == draft.items.count
        return VStack(alignment: .leading, spacing: 12) {
            if item.unsure { Label(t("Check this one", "เช็กรายการนี้", "Sjekk denne"), systemImage: "eye.fill").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.warn) }
            else if item.spot == nil && !photos.isEmpty { Text(t("Drag and zoom the photo to find this line.", "เลื่อนและซูมรูปเพื่อหารายการนี้", "Dra og zoom i bildet for å finne linjen.")).font(.subheadline).foregroundStyle(Theme.ink2) }
            HStack(spacing: 8) {
                TextField(t("Item", "รายการ", "Vare"), text: edit(item.id, \.name, "")).font(.system(.subheadline, design: .monospaced)).input()
                AmountField(title: "0", value: Binding(get: { value(item.id) == 0 ? nil : value(item.id) }, set: { edit(item.id, \.price, 0).wrappedValue = $0 ?? 0 })).input().frame(width: 112)
            }.id(item.id)
            state
            HStack(spacing: 8) {
                small("chevron.left", t("Previous", "ก่อนหน้า", "Forrige")) { if i > 0 { id = draft.items[i - 1].id } }.disabled(i == 0).opacity(i == 0 ? 0.4 : 1)
                small("plus", t("Add item", "เพิ่มรายการ", "Legg til vare")) {
                    let new = BillDraft.Item(shares: item.shares)
                    draft.items.insert(new, at: i + 1); id = new.id
                }
                small("trash", t("Delete \(item.name)", "ลบ \(item.name)", "Slett \(item.name)")) {
                    let next = last ? (i > 0 ? draft.items[i - 1].id : nil) : draft.items[i + 1].id
                    draft.items.remove(at: i); id = next
                    if next == nil { dismiss() }
                }
                Button(last ? t("Done", "เสร็จ", "Ferdig") : t("Right, next", "ถูกแล้ว ต่อไป", "Riktig, neste")) {
                    draft.items[i].unsure = false
                    if last { dismiss() } else { id = draft.items[i + 1].id }
                }.buttonStyle(.main)
            }
        }
        .padding(16).frame(maxWidth: 592).frame(maxWidth: .infinity).background(Theme.bg.ignoresSafeArea())
    }
    /// How far the items are from the printed total, while they are being corrected.
    @ViewBuilder private var state: some View {
        if let printed = draft.mismatch {
            let gap = printed - draft.itemSum, m = Money.text(abs(gap), draft.currency), all = Money.text(printed, draft.currency)
            Text(gap > 0 ? t("\(m) is missing before the items add up to \(all)", "ยังขาดอีก \(m) รายการถึงจะรวมได้ \(all)", "\(m) mangler før varene blir \(all)")
                 : t("\(m) too much for the items to add up to \(all)", "เกินมา \(m) รายการต้องรวมได้ \(all)", "\(m) for mye til at varene blir \(all)"))
                .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.warn).fixedSize(horizontal: false, vertical: true)
        } else if draft.printedTotal != nil && draft.total == nil {
            Label(t("Adds up", "ยอดตรง", "Stemmer"), systemImage: "checkmark").font(.subheadline.weight(.semibold)).foregroundStyle(Theme.get)
        }
    }
    private func small(_ icon: String, _ label: String, _ action: @escaping () -> Void) -> some View {
        Button(action: action) { Image(systemName: icon).font(.body.weight(.semibold)).frame(width: 44, height: 52).background(Theme.line2, in: RoundedRectangle(cornerRadius: 14)).contentShape(Rectangle()) }
            .buttonStyle(.plain).accessibilityLabel(label)
    }

    // By id, because a field can still be asked for its value after its item has been deleted.
    private func value(_ id: UUID) -> Int { draft.items.first { $0.id == id }?.price ?? 0 }
    private func edit<V>(_ id: UUID, _ path: WritableKeyPath<BillDraft.Item, V>, _ none: V) -> Binding<V> {
        Binding(get: { draft.items.first { $0.id == id }?[keyPath: path] ?? none },
                set: { v in if let i = draft.items.firstIndex(where: { $0.id == id }) { draft.items[i][keyPath: path] = v } })
    }
}

/// A photo to drag and zoom. It moves to the marked line by itself.
struct ZoomPhoto: UIViewRepresentable {
    let image: UIImage
    let spot: ReceiptSpot?
    func makeUIView(context: Context) -> ZoomView { ZoomView() }
    func updateUIView(_ view: ZoomView, context: Context) { view.show(image, spot) }
}

final class ZoomView: UIScrollView, UIScrollViewDelegate {
    private let picture = UIImageView(), mark = UIView()
    private var spot: ReceiptSpot?
    private var fitted: CGSize?

    init() {
        super.init(frame: .zero)
        delegate = self
        showsVerticalScrollIndicator = false; showsHorizontalScrollIndicator = false
        contentInsetAdjustmentBehavior = .never
        mark.layer.borderColor = UIColor(Theme.brand).cgColor
        mark.backgroundColor = UIColor(Theme.brand).withAlphaComponent(0.12)
        picture.addSubview(mark); addSubview(picture)
        isAccessibilityElement = true; accessibilityTraits = .image
        let twice = UITapGestureRecognizer(target: self, action: #selector(whole))
        twice.numberOfTapsRequired = 2
        addGestureRecognizer(twice)
    }
    required init?(coder: NSCoder) { nil }

    func show(_ image: UIImage, _ spot: ReceiptSpot?) {
        guard picture.image !== image || self.spot != spot else { return }
        picture.image = image; self.spot = spot; fitted = nil
        setNeedsLayout()
    }
    override func layoutSubviews() {
        super.layoutSubviews()
        guard fitted != bounds.size, bounds.width > 0, bounds.height > 0 else { return }
        fitted = bounds.size
        fit(to: spot)
    }
    @objc private func whole() { fit(to: nil) }

    private func fit(to spot: ReceiptSpot?) {
        guard let size = picture.image?.size, size.width > 0, size.height > 0 else { return }
        let least = min(bounds.width / size.width, bounds.height / size.height)
        minimumZoomScale = 0.001; maximumZoomScale = 100; zoomScale = 1
        picture.frame = CGRect(origin: .zero, size: size); contentSize = size
        mark.isHidden = self.spot == nil
        if let s = self.spot {
            let line = CGRect(x: s.x * size.width, y: s.y * size.height, width: s.width * size.width, height: s.height * size.height)
            mark.frame = line.insetBy(dx: -size.width * 0.01, dy: -line.height * 0.15)
        }
        var scale = least
        if let spot {
            // The whole line is seen, with its neighbours above and below.
            scale = max(least, min(bounds.width / (max(spot.width, 0.3) * size.width * 1.1), bounds.height / (spot.height * size.height * 4)))
        }
        mark.layer.borderWidth = 2.5 / scale; mark.layer.cornerRadius = 6 / scale
        minimumZoomScale = least; maximumZoomScale = max(least * 8, scale * 2)
        zoomScale = scale
        center()
        let middle = spot == nil ? CGPoint(x: 0.5, y: 0.5) : CGPoint(x: spot!.x + spot!.width / 2, y: spot!.y + spot!.height / 2)
        func offset(_ at: CGFloat, _ content: CGFloat, _ seen: CGFloat, _ inset: CGFloat) -> CGFloat { inset > 0 ? -inset : min(max(at * content - seen / 2, 0), max(content - seen, 0)) }
        contentOffset = CGPoint(x: offset(middle.x, size.width * scale, bounds.width, contentInset.left), y: offset(middle.y, size.height * scale, bounds.height, contentInset.top))
    }
    /// A photo that is smaller than the view stays in the middle.
    private func center() {
        contentInset = UIEdgeInsets(top: max(0, (bounds.height - contentSize.height) / 2), left: max(0, (bounds.width - contentSize.width) / 2), bottom: 0, right: 0)
    }
    func viewForZooming(in _: UIScrollView) -> UIView? { picture }
    func scrollViewDidZoom(_: UIScrollView) { center() }
}

#if targetEnvironment(simulator)
/// An invented receipt, for pictures and tests of the app. Its items add up to 205,10.
func demoReceipt(total: String) -> UIImage {
    let lines = [("FJORD MAT", ""), ("28.12.2026 17:42", ""), ("MELK LETT 1L", "21,90"), ("BRØD GROVT", "38,50"), ("OST HVIT 500G", "89,80"), ("KAFFE", "54,90"), ("TOTALT", total)]
    let format = UIGraphicsImageRendererFormat()
    format.scale = 1
    return UIGraphicsImageRenderer(size: CGSize(width: 1000, height: 1100), format: format).image { c in
        UIColor(white: 0.55, alpha: 1).setFill(); c.fill(CGRect(x: 0, y: 0, width: 1000, height: 1100))
        UIColor(white: 0.97, alpha: 1).setFill(); c.fill(CGRect(x: 90, y: 40, width: 820, height: 1020))
        let style: [NSAttributedString.Key: Any] = [.font: UIFont.monospacedSystemFont(ofSize: 42, weight: .medium), .foregroundColor: UIColor.black]
        for (i, l) in lines.enumerated() {
            let y = CGFloat(120 + i * 120), price = l.1 as NSString
            (l.0 as NSString).draw(at: CGPoint(x: 140, y: y), withAttributes: style)
            price.draw(at: CGPoint(x: 860 - price.size(withAttributes: style).width, y: y), withAttributes: style)
        }
    }
}
#endif
