import PhotosUI
import SwiftUI
import TripSplitCore
import VisionKit

struct BillEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let book: any Book
    let detail: TripDetail
    @State var draft: BillDraft
    let canPick: Bool
    let saved: () -> Void
    /// More receipts from the same photos, after this one.
    @State private var next: [BillDraft] = []
    @State private var picked: [PhotosPickerItem] = []
    @State private var picking = false
    @State private var camera = false
    @State private var paywall = false
    @State private var reading = false
    @State private var busy = false
    @State private var problem: String?

    private var group: String { detail.trip.currency }
    private var members: [Member] { detail.members }

    var body: some View {
        NavigationStack {
            Form {
                scan
                Section {
                    TextField(t("What was it?", "ค่าอะไร", "Hva var det?"), text: $draft.title)
                    LabeledContent(t("Total", "ยอดรวม", "Totalt")) {
                        AmountField(title: Money.plain(draft.itemSum), value: $draft.total).font(.title3.weight(.semibold))
                    }
                    Picker(t("Currency", "สกุลเงิน", "Valuta"), selection: $draft.currency) { ForEach(Money.currencies, id: \.self) { Text($0) } }
                    if draft.currency != group {
                        LabeledContent("1 \(draft.currency) = … \(group)") { NumberField(title: "0", value: $draft.rate) }
                    }
                    Picker(t("Category", "หมวด", "Kategori"), selection: $draft.category) { ForEach(TripSplitCore.Category.allCases, id: \.self) { Label($0.word, systemImage: $0.icon).tag($0) } }
                    DatePicker(t("When", "เมื่อไหร่", "Når"), selection: Binding(get: { BillDraft.stamp.date(from: String(draft.at.prefix(16))) ?? Date() }, set: { draft.at = BillDraft.stamp.string(from: $0) }))
                } footer: {
                    if let printed = draft.printedTotal {
                        Label(t("The receipt says \(Money.text(printed, draft.currency)). Check the items.", "ในใบเสร็จเขียน \(Money.text(printed, draft.currency)) ช่วยเช็กรายการอีกที", "Kvitteringen sier \(Money.text(printed, draft.currency)). Sjekk varene."), systemImage: "exclamationmark.triangle").foregroundStyle(Theme.minus)
                    } else if draft.check {
                        Label(t("Not everything could be read with certainty. Please check.", "อ่านได้ไม่ชัวร์ทั้งหมด ช่วยเช็กอีกที", "Ikke alt kunne leses sikkert. Sjekk gjerne."), systemImage: "exclamationmark.triangle")
                    }
                }
                paid
                split
                if draft.mode == .items { items }
                result
                Section { TextField(t("Note", "โน้ต", "Notat"), text: $draft.note, axis: .vertical) }
            }
            .paper()
            .navigationTitle(draft.id == nil ? t("New bill", "บิลใหม่", "Ny regning") : t("Edit bill", "แก้ไขบิล", "Rediger regning"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "ยกเลิก", "Avbryt")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(next.isEmpty ? t("Save", "บันทึก", "Lagre") : t("Next", "ถัดไป", "Neste")) { save() }.disabled(busy || reading) }
            }
            .interactiveDismissDisabled(reading || busy)
            .photosPicker(isPresented: $picking, selection: $picked, maxSelectionCount: 6, matching: .images)
            .onChange(of: picked) { load(picked) }
            .onChange(of: draft.currency) { fetchRate() }
            .fullScreenCover(isPresented: $camera) { DocumentCamera { read($0) }.ignoresSafeArea() }
            .sheet(isPresented: $paywall) { PaywallView() }
            .problem($problem)
        }
    }

    // MARK: Reading a receipt

    private var scan: some View {
        Section {
            if reading {
                HStack { ProgressView(); Text(t("Reading the receipt…", "กำลังอ่านใบเสร็จ…", "Leser kvitteringen…")) }
            } else {
                if VNDocumentCameraViewController.isSupported { Button(t("Scan receipt", "สแกนใบเสร็จ", "Skann kvittering"), systemImage: "doc.viewfinder") { allowed { camera = true } } }
                Button(t("Read from photos", "อ่านจากรูปภาพ", "Les fra bilder"), systemImage: "photo") { allowed { picking = true } }
            }
            let kept = draft.keptPhotos.count + draft.newPhotos.count
            if kept > 0 { Label(t("Photos: \(kept)", "รูป: \(kept)", "Bilder: \(kept)"), systemImage: "paperclip").foregroundStyle(.secondary) }
        } footer: {
            if !model.membership.unlimited {
                let left = model.membership.allowance.left()
                Text(t("Free readings left this month: \(left). A reading that does not add up is not counted.", "อ่านฟรีเดือนนี้เหลือ \(left) ครั้ง ถ้าอ่านแล้วยอดไม่ตรง ไม่นับ", "Gratis lesinger igjen denne måneden: \(left). En lesing som ikke stemmer, telles ikke."))
            }
        }
    }
    private func allowed(_ go: () -> Void) { if model.membership.mayScan { go() } else { paywall = true } }

    private func load(_ items: [PhotosPickerItem]) {
        guard !items.isEmpty else { return }
        Task {
            var images: [UIImage] = []
            for i in items { if let data = try? await i.loadTransferable(type: Data.self), let image = UIImage(data: data) { images.append(image) } }
            picked = []
            read(images)
        }
    }
    private func read(_ images: [UIImage]) {
        guard !images.isEmpty, !reading else { return }
        reading = true
        Task {
            defer { reading = false }
            let photos = images.compactMap(\.receiptPhoto), ids = members.map(\.id)
            let found = await ReceiptReader.read(photos, hint: draft.currency)
            guard !found.isEmpty else {
                draft.newPhotos += photos
                problem = t("No amounts could be read. The photo is kept with the bill, and this did not use a reading.", "อ่านยอดเงินไม่ได้ เก็บรูปไว้กับบิลแล้ว และไม่นับโควตา", "Fant ingen beløp. Bildet følger regningen, og dette brukte ingen lesing.")
                return
            }
            if ScanAllowance.costs(found) { model.membership.countScan() }
            var base = draft
            base.mode = .equal
            let all = found.map { r -> BillDraft in
                var d = BillDraft(r, photos: photos, base: base, members: ids)
                d.mode = d.items.isEmpty ? .equal : .items
                return d
            }
            draft = all[0]; next = Array(all.dropFirst())
        }
    }
    private func fetchRate() {
        let from = draft.currency
        guard from != group else { draft.rate = nil; return }
        Task { do { let r = try await book.rate(from: from, to: group); if draft.currency == from { draft.rate = r } } catch { problem = words(error) } }
    }

    // MARK: Who paid

    private var paid: some View {
        Section {
            if draft.payers.count > 1 {
                ForEach(members) { m in LabeledContent(m.shown) { AmountField(title: "0", value: Binding(get: { draft.payers[m.id] }, set: { draft.payers[m.id] = $0 ?? 0 })) } }
                Button(t("One person paid", "คนเดียวจ่าย", "Én betalte")) { draft.payers = [:] }
            } else {
                Picker(t("Paid by", "คนจ่าย", "Betalt av"), selection: $draft.paidBy) { ForEach(members) { Text($0.shown).tag($0.id) } }
                if members.count > 1 { Button(t("Several people paid", "จ่ายหลายคน", "Flere betalte")) { draft.payers = Dictionary(uniqueKeysWithValues: members.map { ($0.id, $0.id == draft.paidBy ? draft.sum : 0) }) } }
            }
        }
    }

    // MARK: How it is split

    private var split: some View {
        Section {
            Picker(t("Split", "หารแบบ", "Del"), selection: $draft.mode) { ForEach(SplitMode.allCases, id: \.self) { Text($0.word).tag($0) } }
                .onChange(of: draft.mode) { draft.numbers = [:]; if draft.mode != .items { if draft.total == nil && draft.itemSum > 0 { draft.total = draft.itemSum }; draft.claiming = false } }
            switch draft.mode {
            case .equal: PeoplePicker(members: members, chosen: $draft.people)
            case .items: if canPick { Toggle(t("Everyone picks their own items", "ให้แต่ละคนเลือกรายการเอง", "Alle velger sine egne varer"), isOn: $draft.claiming) }
            case .exact: ForEach(members) { m in LabeledContent(m.shown) { AmountField(title: "0", value: Binding(get: { draft.numbers[m.id].map { Int($0) } }, set: { draft.numbers[m.id] = $0.map(Double.init) })) } }
            case .shares, .percent: ForEach(members) { m in LabeledContent(m.shown) { HStack(spacing: 2) { NumberField(title: "0", value: Binding(get: { draft.numbers[m.id] }, set: { draft.numbers[m.id] = $0 })); if draft.mode == .percent { Text("%") } } } }
            }
        }
    }

    private var items: some View {
        Section(t("Items", "รายการ", "Varer")) {
            ForEach($draft.items) { $item in
                VStack(alignment: .leading, spacing: 8) {
                    HStack {
                        TextField(t("Item", "รายการ", "Vare"), text: $item.name)
                        AmountField(title: "0", value: Binding(get: { item.price }, set: { item.price = $0 ?? 0 })).frame(width: 100)
                    }
                    if !draft.claiming { PeoplePicker(members: members, chosen: $item.shares) }
                }
            }
            .onDelete { draft.items.remove(atOffsets: $0) }
            Button(t("Add item", "เพิ่มรายการ", "Legg til vare"), systemImage: "plus") { draft.items.append(.init(shares: members.map(\.id))) }
        }
    }

    @ViewBuilder private var result: some View {
        if draft.sum > 0 && !draft.claiming && draft.problem(groupCurrency: group) == nil {
            Section(t("Each pays", "แต่ละคนจ่าย", "Hver betaler")) {
                let shares = draft.shares(members: members.map(\.id))
                ForEach(members) { m in if let v = shares[m.id], v != 0 { LabeledContent(m.shown) { Text(Money.text(v, draft.currency)).monospacedDigit() } } }
            }
        }
    }

    private func save() {
        // Rows left at zero did not pay.
        draft.payers = draft.payers.filter { $0.value != 0 }
        if draft.payers.count == 1, let only = draft.payers.first, only.value == draft.sum { draft.paidBy = only.key; draft.payers = [:] }
        if draft.title.trimmingCharacters(in: .whitespaces).isEmpty { draft.title = draft.category.word }
        if let p = draft.problem(groupCurrency: group) { problem = words(p, currency: draft.currency); return }
        busy = true
        Task {
            defer { busy = false }
            do {
                try await book.save(draft, in: detail)
                saved()
                if next.isEmpty { dismiss() } else { draft = next.removeFirst() }
            } catch { problem = words(error, currency: draft.currency) }
        }
    }
}

private extension UIImage {
    /// Upright and small enough to store, large enough to read.
    var receiptPhoto: Data? {
        let scale = min(1, 2400 / max(size.width * self.scale, size.height * self.scale))
        let to = CGSize(width: size.width * self.scale * scale, height: size.height * self.scale * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: to, format: format).image { _ in draw(in: CGRect(origin: .zero, size: to)) }.jpegData(compressionQuality: 0.8)
    }
}

/// Apple's document camera: finds the paper and takes several pages.
struct DocumentCamera: UIViewControllerRepresentable {
    @Environment(\.dismiss) private var dismiss
    let done: ([UIImage]) -> Void
    func makeUIViewController(context: Context) -> VNDocumentCameraViewController {
        let c = VNDocumentCameraViewController()
        c.delegate = context.coordinator
        return c
    }
    func updateUIViewController(_: VNDocumentCameraViewController, context: Context) {}
    func makeCoordinator() -> Coordinator { Coordinator(self) }
    final class Coordinator: NSObject, VNDocumentCameraViewControllerDelegate {
        let parent: DocumentCamera
        init(_ parent: DocumentCamera) { self.parent = parent }
        func documentCameraViewController(_: VNDocumentCameraViewController, didFinishWith scan: VNDocumentCameraScan) {
            let pages = (0..<min(scan.pageCount, 6)).map(scan.imageOfPage)
            parent.dismiss()
            parent.done(pages)
        }
        func documentCameraViewControllerDidCancel(_: VNDocumentCameraViewController) { parent.dismiss() }
        func documentCameraViewController(_: VNDocumentCameraViewController, didFailWithError _: Error) { parent.dismiss() }
    }
}
