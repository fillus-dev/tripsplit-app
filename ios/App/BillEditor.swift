import PhotosUI
import SwiftUI
import TripSplitCore
import VisionKit

/// One question at a time: the photo, what was read, and how it is split.
struct BillEditor: View {
    enum Step: Int { case photo, check, split }
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let book: any Book
    let detail: TripDetail
    let me: Int
    @State var draft: BillDraft
    let canPick: Bool
    let saved: () -> Void
    @State private var step = Step.photo
    /// More receipts from the same photos, after this one.
    @State private var next: [BillDraft] = []
    @State private var count = 1
    /// The items are being corrected by hand.
    @State private var fixing = false
    @State private var details = false
    @State private var picked: [PhotosPickerItem] = []
    @State private var picking = false
    @State private var camera = false
    @State private var paywall = false
    @State private var reading = false
    @State private var busy = false
    @State private var problem: String?
    @State private var comparing: Comparing?
    private struct Comparing: Identifiable { let id = UUID(); var item: UUID? }

    private var group: String { detail.trip.currency }
    private var members: [Member] { detail.members }
    private func name(_ m: Member) -> String { m.id == me ? t("Me", "ฉัน", "Meg") : m.shown }

    /// A saved bill has no photo step.
    private var steps: Int { draft.id == nil ? 3 : 2 }
    private var at: Int { max(1, step.rawValue + 1 - (3 - steps)) }
    private var place: String {
        let s = t("Step \(at) of \(steps)", "ขั้นที่ \(at) จาก \(steps)", "Steg \(at) av \(steps)")
        return count > 1 ? s + " · " + t("receipt \(count - next.count) of \(count)", "บิลที่ \(count - next.count) จาก \(count)", "kvittering \(count - next.count) av \(count)") : s
    }

    var body: some View {
        Page(title: draft.id == nil ? t("Add bill", "เพิ่มบิล", "Ny regning") : t("Edit bill", "แก้ไขบิล", "Rediger regning"), sub: place) {
            RoundButton(icon: "xmark", label: t("Close", "ปิด", "Lukk")) { dismiss() }.disabled(busy)
        } right: {} content: {
            HStack(spacing: 6) { ForEach(0..<steps, id: \.self) { Capsule().fill($0 < at ? Theme.brand : Theme.line).frame(height: 5) } }.padding(.bottom, 8).accessibilityHidden(true)
            if reading { readingNow } else {
                switch step {
                case .photo: photo
                case .check: check
                case .split: split
                }
            }
        }
        .safeAreaInset(edge: .bottom, spacing: 0) { if !reading && step != .photo { bottom } }
        .problem($problem)
        .photosPicker(isPresented: $picking, selection: $picked, maxSelectionCount: 6, matching: .images)
        .onChange(of: picked) { load(picked) }
        .fullScreenCover(isPresented: $camera) { DocumentCamera { read($0) }.ignoresSafeArea() }
        .sheet(isPresented: $paywall) { PaywallView() }
        .fullScreenCover(item: $comparing) { CompareView(book: book, trip: detail.trip.id, draft: $draft, id: $0.item) }
        .onAppear {
            #if targetEnvironment(simulator)
            switch ProcessInfo.processInfo.environment["DEMO"] {
            case "scan" where step == .photo: read([demoReceipt(total: "225,10")])
            case "receipt" where step == .photo: read([demoReceipt(total: "205,10")])
            default: break
            }
            #endif
            if draft.id != nil { step = ProcessInfo.processInfo.environment["DEMO"] == "split" ? .split : .check }
        }
    }

    // MARK: 1. The photo

    private var hasCamera: Bool { VNDocumentCameraViewController.isSupported }

    @ViewBuilder private var photo: some View {
        Question(text: t("Take a photo of the receipt", "ถ่ายรูปบิล", "Ta bilde av kvitteringen"),
                 sub: t("The items and the total are read for you, on this phone.", "แอปอ่านรายการกับยอดรวมให้ในเครื่องนี้เลย", "Varene og totalen leses for deg, på denne telefonen."))
        Button { allowed { if hasCamera { camera = true } else { picking = true } } } label: {
            VStack(spacing: 10) {
                Image(systemName: hasCamera ? "camera" : "photo.on.rectangle").font(.system(size: 46, weight: .medium)).foregroundStyle(Theme.brand)
                Text(hasCamera ? t("Tap to take a photo", "แตะเพื่อถ่ายรูป", "Trykk for å ta bilde") : t("Tap to choose photos", "แตะเพื่อเลือกรูป", "Trykk for å velge bilder")).font(.display(20)).foregroundStyle(Theme.ink)
                Text(t("A long receipt can be several photos", "บิลยาวถ่ายหลายรูปได้", "En lang kvittering kan være flere bilder")).font(.subheadline).foregroundStyle(Theme.ink2)
            }
            .padding(24).frame(maxWidth: .infinity, minHeight: 280).background(Theme.card, in: RoundedRectangle(cornerRadius: 24))
            .overlay(RoundedRectangle(cornerRadius: 24).strokeBorder(Theme.line, style: StrokeStyle(lineWidth: 2, dash: [8, 6]))).contentShape(Rectangle())
        }.buttonStyle(.plain)
        Note(text: t("Lay the receipt flat in good light, with all of it in the picture. Then it is read best.", "วางบิลให้เรียบ แสงพอ และถ่ายให้เห็นครบทั้งใบ จะอ่านได้ตรงที่สุด", "Legg kvitteringen flatt i godt lys, med hele i bildet. Da leses den best."), icon: "lightbulb", info: true)
        if hasCamera { Button { allowed { picking = true } } label: { Label(t("Choose from photos", "เลือกจากอัลบั้ม", "Velg fra bilder"), systemImage: "photo.on.rectangle") }.buttonStyle(.ghost) }
        Button(t("No receipt? Type the amount", "ไม่มีบิล? พิมพ์ยอดเอง", "Ingen kvittering? Skriv beløpet")) { step = .check }.buttonStyle(LinkButtonStyle()).frame(maxWidth: .infinity)
        if !model.membership.unlimited && !model.membership.tester {
            let left = model.membership.allowance.left()
            Note(text: t("Free readings left this month: \(left). A reading that does not add up is not counted.", "อ่านฟรีเดือนนี้เหลือ \(left) ครั้ง ถ้าอ่านแล้วยอดไม่ตรง ไม่นับ", "Gratis lesinger igjen denne måneden: \(left). En lesing som ikke stemmer, telles ikke."), icon: "doc.viewfinder", info: true)
        }
    }

    private var readingNow: some View {
        VStack(spacing: 14) {
            Spinner()
            Text(t("Reading the receipt…", "กำลังอ่านบิล…", "Leser kvitteringen…")).font(.display(20))
            Text(t("The photo stays on this phone", "รูปไม่ออกจากเครื่องนี้", "Bildet blir på denne telefonen")).foregroundStyle(Theme.ink2)
        }.frame(maxWidth: .infinity).padding(.vertical, 90)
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
            let photos = images.compactMap { $0.receiptPhoto() }, ids = members.map(\.id)
            let found = await ReceiptReader.read(images.compactMap { $0.receiptPhoto(longest: 4000, quality: 0.9) }, hint: draft.currency)
            guard !found.isEmpty else {
                draft.newPhotos += photos
                step = .check
                problem = t("No amounts could be read. The photo is kept with the bill, and this did not use a reading.", "อ่านยอดเงินไม่ได้ เก็บรูปไว้กับบิลแล้ว และไม่นับโควตา", "Fant ingen beløp. Bildet følger regningen, og dette brukte ingen lesing.")
                return
            }
            if ScanAllowance.costs(found) { model.membership.countScan() }
            var base = draft
            base.mode = .equal
            let all = found.map { r -> BillDraft in
                var d = BillDraft(r, photos: photos, base: base, members: ids)
                d.mode = d.items.isEmpty ? .equal : .items
                model.memory.correct(&d)
                return d
            }
            draft = all[0]; next = Array(all.dropFirst())
            count = all.count; fixing = false; step = .check
        }
    }
    private func fetchRate() {
        let from = draft.currency
        guard from != group else { draft.rate = nil; return }
        Task { do { let r = try await book.rate(from: from, to: group); if draft.currency == from { draft.rate = r } } catch { problem = words(error) } }
    }

    private func setCurrency(_ c: String) { draft.currency = c; fetchRate() }

    // MARK: 2. What was read

    private var hasItems: Bool { !draft.items.isEmpty }

    @ViewBuilder private var check: some View {
        Question(text: draft.id != nil ? t("Is this right?", "ข้อมูลถูกไหม", "Stemmer dette?") : hasItems ? t("Did we read it right?", "เช็กว่าอ่านถูกไหม", "Leste vi riktig?") : t("What did you pay for?", "จ่ายค่าอะไร", "Hva betalte du for?"),
                 sub: nil)
        if hasItems && draft.id == nil && hasPhoto {
            Note(text: t("The reading may not match the receipt 100%. Tap a line to see it in the photo and correct it.", "แอปอาจอ่านไม่ตรงกับบิล 100% แตะที่รายการเพื่อดูในรูปและแก้ได้เลย", "Lesingen stemmer kanskje ikke 100 % med kvitteringen. Trykk på en linje for å se den i bildet og rette den."), icon: draft.check ? "exclamationmark.triangle.fill" : "eye", info: !draft.check)
        }
        if let printed = draft.mismatch { conflict(printed) }
        if hasPhoto { compareButton }
        if hasItems { receipt } else { byHand }
        paid
        Button { withAnimation(.easeOut(duration: 0.15)) { details.toggle() } } label: {
            HStack(spacing: 8) { Image(systemName: "chevron.right").font(.footnote.weight(.bold)).rotationEffect(.degrees(details ? 90 : 0)); Text(t("More details", "รายละเอียดเพิ่ม", "Flere detaljer")) }
        }.buttonStyle(LinkButtonStyle(color: Theme.ink2)).padding(.top, 6)
        if details || draft.currency != group { moreDetails }
    }

    private var hasPhoto: Bool { !draft.newPhotos.isEmpty || !draft.keptPhotos.isEmpty }
    /// The first one that is most likely wrong, or else the first one.
    private func compare(_ item: UUID? = nil) { comparing = Comparing(item: item ?? (draft.items.first(where: \.unsure) ?? draft.items.first)?.id) }

    private var compareButton: some View {
        Button { compare() } label: {
            HStack(spacing: 12) {
                Group {
                    if let data = draft.newPhotos.first { if let image = UIImage(data: data) { Image(uiImage: image).resizable().scaledToFill() } }
                    else if let id = draft.keptPhotos.first { BillPhoto(book: book, trip: detail.trip.id, id: id) }
                }.frame(width: 52, height: 64).clipShape(RoundedRectangle(cornerRadius: 10))
                VStack(alignment: .leading, spacing: 2) {
                    Text(t("Compare with the photo", "เทียบกับรูป", "Sammenlign med bildet")).font(.display(17))
                    Text(t("Look at the lines one by one", "ดูทีละรายการ", "Se på linjene én etter én")).font(.subheadline).foregroundStyle(Theme.ink2)
                }.multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Chevron()
            }.foregroundStyle(Theme.ink).padding(12).card().contentShape(Rectangle())
        }.buttonStyle(.plain)
    }

    private func conflict(_ printed: Int) -> some View {
        let read = Money.text(printed, draft.currency), sum = Money.text(draft.itemSum, draft.currency)
        return VStack(alignment: .leading, spacing: 10) {
            Text(t("The receipt says \(read), but the items add up to \(sum). Which one is right?", "ในบิลเขียน \(read) แต่รายการรวมได้ \(sum) ยอดไหนถูก", "Kvitteringen sier \(read), men varene blir \(sum). Hva er riktig?")).font(.subheadline.weight(.semibold)).fixedSize(horizontal: false, vertical: true)
            HStack(spacing: 8) {
                Button(read) { draft.total = printed; draft.printedTotal = nil }.buttonStyle(Press(small: true))
                Button(sum) { draft.total = nil; draft.printedTotal = nil }.buttonStyle(Press(kind: .soft, small: true))
            }
        }.foregroundStyle(Theme.warn).padding(14).background(Theme.warnSoft, in: RoundedRectangle(cornerRadius: 14))
    }

    private var receipt: some View {
        VStack(alignment: .leading, spacing: 0) {
            HStack(alignment: .top) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(draft.title.isEmpty ? draft.category.word : draft.title).font(.display(20))
                    Text(longDay(String(draft.at.prefix(10))) + " · " + draft.at.suffix(5)).font(.subheadline).foregroundStyle(Theme.ink3)
                }
                Spacer()
                if draft.id == nil && draft.printedTotal != nil && draft.mismatch == nil && draft.total == nil {
                    Label(t("Adds up", "ยอดตรง", "Stemmer"), systemImage: "checkmark").font(.footnote.weight(.semibold)).foregroundStyle(Theme.get).padding(.horizontal, 10).padding(.vertical, 5).background(Theme.getSoft, in: Capsule())
                }
            }
            Amount(text: Money.text(draft.sum, draft.currency), size: 34).padding(.top, 8)
            if draft.currency != group, let r = draft.rate { Text("≈ " + Money.text(Int((Double(draft.sum) * r).rounded()), group)).font(.subheadline).foregroundStyle(Theme.ink3) }
            VStack(spacing: 0) {
                if fixing { corrections } else { ForEach(draft.items) { item in
                    Button { if hasPhoto { compare(item.id) } else { fixing = true } } label: { ReceiptLine(name: item.name, price: Money.text(item.price, draft.currency), minus: item.price < 0, unsure: item.unsure).contentShape(Rectangle()) }.buttonStyle(.plain)
                } }
            }.padding(.top, 10)
            HStack {
                if fixing { Button { draft.items.append(.init(shares: members.map(\.id))) } label: { Label(t("Add item", "เพิ่มรายการ", "Legg til vare"), systemImage: "plus") } }
                Spacer()
                Button(fixing ? t("Done", "เสร็จ", "Ferdig") : t("Correct the items", "แก้รายการ", "Rett varene")) { fixing.toggle() }
            }.buttonStyle(LinkButtonStyle()).padding(.top, 4)
        }.card(18)
    }
    @ViewBuilder private var corrections: some View {
        ForEach($draft.items) { $item in
            HStack(spacing: 8) {
                TextField(t("Item", "รายการ", "Vare"), text: $item.name).font(.system(.footnote, design: .monospaced)).input()
                AmountField(title: "0", value: Binding(get: { item.price == 0 ? nil : item.price }, set: { item.price = $0 ?? 0 })).input().frame(width: 104)
                Button { let id = item.id; draft.items.removeAll { $0.id == id } } label: { Image(systemName: "trash").font(.subheadline).foregroundStyle(Theme.ink2).frame(width: 36, height: 44).contentShape(Rectangle()) }
                    .buttonStyle(.plain).accessibilityLabel(t("Delete \(item.name)", "ลบ \(item.name)", "Slett \(item.name)"))
            }.padding(.vertical, 4)
        }
        Labeled(label: t("Total on the receipt, if it is different", "ยอดในบิล ถ้าไม่เท่ากับรายการ", "Total på kvitteringen, hvis den er annerledes")) { AmountField(title: Money.plain(draft.itemSum), value: $draft.total).input() }.padding(.top, 8)
    }

    private var byHand: some View {
        VStack(alignment: .leading, spacing: 14) {
            Labeled(label: t("Amount in \(draft.currency)", "ยอดเงิน (\(draft.currency))", "Beløp i \(draft.currency)")) { AmountField(title: "0", value: $draft.total, align: .leading).font(.display(30)).input() }
            Labeled(label: t("What was it?", "ค่าอะไร", "Hva var det?")) { TextField(t("Taxi, dinner …", "แท็กซี่ มื้อเย็น …", "Taxi, middag …"), text: $draft.title).input() }
            categories
            Button { draft.total = nil; draft.items = [.init(shares: members.map(\.id))]; draft.mode = .items; fixing = true } label: { Label(t("Write the items instead", "ใส่ทีละรายการแทน", "Skriv varene i stedet"), systemImage: "list.bullet") }.buttonStyle(LinkButtonStyle())
        }.card(16)
    }
    private var categories: some View {
        Flow {
            ForEach(TripSplitCore.Category.allCases, id: \.self) { c in
                Chip(text: c.word, on: draft.category == c) { draft.category = c } lead: { Tile(icon: c.icon, color: c.color, size: 32) }
            }
        }
    }

    @ViewBuilder private var paid: some View {
        Heading(text: t("Who paid?", "ใครจ่าย?", "Hvem betalte?"))
        if draft.payers.count > 1 {
            VStack(spacing: 10) {
                ForEach(members) { m in number(m) { AmountField(title: "0", value: Binding(get: { draft.payers[m.id] == 0 ? nil : draft.payers[m.id] }, set: { draft.payers[m.id] = $0 ?? 0 })) } }
                Button(t("One person paid", "คนเดียวจ่าย", "Én betalte")) { draft.payers = [:] }.buttonStyle(LinkButtonStyle())
            }.card(16)
        } else {
            Flow {
                ForEach(members) { m in Chip(text: name(m), on: draft.paidBy == m.id) { draft.paidBy = m.id } lead: { Avatar(member: m, size: 30) } }
            }
            if members.count > 1 { Button(t("Several people paid", "จ่ายหลายคน", "Flere betalte")) { draft.payers = Dictionary(uniqueKeysWithValues: members.map { ($0.id, $0.id == draft.paidBy ? draft.sum : 0) }) }.buttonStyle(LinkButtonStyle()) }
        }
    }
    private func number(_ m: Member, @ViewBuilder _ field: () -> some View) -> some View {
        HStack(spacing: 10) { Avatar(member: m, size: 30); Text(name(m)).lineLimit(1); Spacer(minLength: 4); field().accessibilityLabel(name(m)).input().frame(width: 130) }
    }

    private var moreDetails: some View {
        VStack(alignment: .leading, spacing: 14) {
            if hasItems {
                Labeled(label: t("Shop or name", "ร้านหรือชื่อบิล", "Butikk eller navn")) { TextField("", text: $draft.title).input() }
                categories
            }
            Labeled(label: t("When", "เมื่อไหร่", "Når")) { DateField(date: Binding(get: { BillDraft.stamp.date(from: String(draft.at.prefix(16))) ?? Date() }, set: { draft.at = BillDraft.stamp.string(from: $0) })) }
            HStack(alignment: .top, spacing: 10) {
                Labeled(label: t("Currency", "สกุลเงิน", "Valuta")) { CurrencyField(currency: Binding(get: { draft.currency }, set: setCurrency)) }
                if draft.currency != group { Labeled(label: "1 \(draft.currency) = … \(group)") { NumberField(title: "0", value: $draft.rate).input() } }
            }
            Labeled(label: t("Note", "โน้ต", "Notat")) { TextField("", text: $draft.note, axis: .vertical).input() }
            if !draft.keptPhotos.isEmpty || !draft.newPhotos.isEmpty {
                Labeled(label: t("Photos", "รูป", "Bilder")) {
                    ScrollView(.horizontal, showsIndicators: false) {
                        HStack(spacing: 10) {
                            ForEach(draft.keptPhotos, id: \.self) { id in thumb(BillPhoto(book: book, trip: detail.trip.id, id: id)) { draft.keptPhotos.removeAll { $0 == id } } }
                            ForEach(Array(draft.newPhotos.enumerated()), id: \.element) { i, data in
                                thumb(Group { if let image = UIImage(data: data) { Image(uiImage: image).resizable().scaledToFill() } }) { draft.newPhotos.remove(at: i) }
                            }
                        }
                    }
                }
            }
        }.card(16)
    }
    private func thumb(_ image: some View, remove: @escaping () -> Void) -> some View {
        image.frame(width: 84, height: 110).clipShape(RoundedRectangle(cornerRadius: 12)).overlay(alignment: .topTrailing) {
            Button(action: remove) { Image(systemName: "xmark").font(.caption2.weight(.heavy)).foregroundStyle(.white).frame(width: 26, height: 26).background(.black.opacity(0.6), in: Circle()).frame(width: 40, height: 40) }
                .buttonStyle(.plain).accessibilityLabel(t("Remove photo", "เอารูปออก", "Fjern bilde"))
        }
    }

    // MARK: 3. How it is split

    private var byNumber: Bool { [.shares, .percent, .exact].contains(draft.mode) }
    private func choose(_ m: SplitMode, claiming: Bool = false) {
        if draft.mode != m { draft.numbers = [:] }
        draft.mode = m; draft.claiming = claiming
    }

    @ViewBuilder private var split: some View {
        Question(text: t("How do you split it?", "หารยังไง?", "Hvordan deler dere?"), sub: t("Most of the time “Equally” is enough", "ส่วนใหญ่ “หารเท่ากัน” ก็พอ", "Som regel holder «Likt»"))
        option("equal", t("Equally", "หารเท่ากัน", "Likt"), t("Everyone pays the same", "ทุกคนจ่ายเท่ากัน", "Alle betaler like mye"), draft.mode == .equal) { choose(.equal) }
        if hasItems {
            option("list.bullet", t("By item", "แยกตามรายการ", "Per vare"), t("Tap who had what", "แตะว่าใครกินอะไร", "Trykk på hvem som hadde hva"), draft.mode == .items && !draft.claiming) { choose(.items) }
            if canPick { option("hand.tap", t("Everyone picks their own", "ให้แต่ละคนเลือกเอง", "Alle velger selv"), t("Friends tap their items on their own phone", "เพื่อนกดเลือกในมือถือตัวเอง", "Vennene trykker på sine varer på egen telefon"), draft.mode == .items && draft.claiming) { choose(.items, claiming: true) } }
        }
        option("slider.horizontal.3", t("Another way", "แบบอื่น", "En annen måte"), t("Shares, percent or exact amounts", "สัดส่วน เปอร์เซ็นต์ หรือระบุยอดเอง", "Andeler, prosent eller nøyaktige beløp"), byNumber) { if !byNumber { choose(.shares) } }
        Group {
            switch draft.mode {
            case .equal: PeoplePicker(members: members, chosen: $draft.people)
            case .items: if !draft.claiming { items }
            case .shares, .percent, .exact: numbers
            }
        }.padding(.top, 8)
    }

    private func option(_ icon: String, _ title: String, _ sub: String, _ on: Bool, _ action: @escaping () -> Void) -> some View {
        Button(action: action) {
            HStack(spacing: 12) {
                Tile(icon: icon, color: on ? Theme.brand : Theme.ink2)
                VStack(alignment: .leading, spacing: 2) { Text(title).font(.display(17)); Text(sub).font(.subheadline).foregroundStyle(Theme.ink2) }.multilineTextAlignment(.leading)
                Spacer(minLength: 0)
                Circle().strokeBorder(on ? Theme.brand : Theme.line, lineWidth: on ? 7 : 2).frame(width: 22, height: 22)
            }
            .foregroundStyle(Theme.ink).padding(14).background(on ? Theme.brandSoft : Theme.card, in: RoundedRectangle(cornerRadius: 18))
            .overlay(RoundedRectangle(cornerRadius: 18).strokeBorder(on ? Theme.brand : Theme.line, lineWidth: 2)).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    }

    private var items: some View {
        VStack(alignment: .leading, spacing: 0) {
            Text(t("Tap who had each item", "แตะคนที่กินหรือใช้แต่ละรายการ", "Trykk på hvem som hadde hver vare")).font(.subheadline).foregroundStyle(Theme.ink3).padding(.bottom, 10)
            ForEach($draft.items) { $item in
                VStack(alignment: .leading, spacing: 6) {
                    HStack(alignment: .firstTextBaseline) {
                        Text(item.name).font(.system(.footnote, design: .monospaced).weight(.medium)); Spacer()
                        Text(Money.text(item.price, draft.currency)).font(.subheadline.weight(.semibold)).monospacedDigit()
                    }
                    MiniPicker(members: members, chosen: $item.shares).padding(.leading, -5)
                }.padding(.vertical, 10).overlay(alignment: .top) { Dashes() }
            }
        }.card(18)
    }
    private var numbers: some View {
        VStack(spacing: 12) {
            Segments(options: [(SplitMode.shares, t("Shares", "สัดส่วน", "Andeler")), (.percent, "%"), (.exact, t("Amounts", "ระบุยอด", "Beløp"))], chosen: Binding(get: { draft.mode }, set: { choose($0) }))
            ForEach(members) { m in
                number(m) {
                    if draft.mode == .exact { AmountField(title: "0", value: Binding(get: { draft.numbers[m.id].map { Int($0) } }, set: { draft.numbers[m.id] = $0.map(Double.init) })) }
                    else { NumberField(title: "0", value: Binding(get: { draft.numbers[m.id] }, set: { draft.numbers[m.id] = $0 })) }
                }
            }.id(draft.mode)
        }.card(16)
    }

    // MARK: The bottom

    private var bottom: some View {
        VStack(spacing: 0) {
            if step == .split && !draft.claiming { result }
            BottomBar {
                HStack(spacing: 10) {
                    if step == .split || draft.id == nil { Button { step = step == .split ? .check : .photo } label: { Label(t("Back", "กลับ", "Tilbake"), systemImage: "chevron.left") }.buttonStyle(Press(kind: .soft, wide: false)).disabled(busy) }
                    if step == .check { Button(t("Next", "ต่อไป", "Neste")) { goOn() }.buttonStyle(.main) }
                    else { Button { save() } label: { Label(t("Save bill", "บันทึกบิล", "Lagre"), systemImage: "checkmark") }.buttonStyle(.main).disabled(busy) }
                }
            }
        }
    }
    private func goOn() {
        if draft.mismatch != nil { problem = t("Correct the items, or choose which amount is right, first.", "แก้รายการ หรือเลือกยอดที่ถูกก่อน", "Rett varene, eller velg hvilket beløp som er riktig, først."); return }
        draft.items.removeAll { $0.name.trimmingCharacters(in: .whitespaces).isEmpty && $0.price == 0 }
        if !hasItems && draft.mode == .items { choose(.equal) }
        var d = draft
        d.mode = .equal; d.people = members.map(\.id)  // only what this step asks for
        if let p = d.problem(groupCurrency: group) { problem = words(p, currency: draft.currency); return }
        fixing = false; step = .split
    }

    private var result: some View {
        let wrong = draft.problem(groupCurrency: group), shares = draft.shares(members: members.map(\.id))
        return VStack(alignment: .leading, spacing: 8) {
            Text(t("Each pays", "แต่ละคนจ่าย", "Hver betaler")).font(.subheadline).opacity(0.75)
            if let wrong { Text(words(wrong, currency: draft.currency)).font(.subheadline.weight(.semibold)) } else {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 14) {
                        ForEach(members.filter { (shares[$0.id] ?? 0) != 0 }) { m in
                            HStack(spacing: 8) {
                                Avatar(member: m, size: 26)
                                VStack(alignment: .leading, spacing: 0) { Text(name(m)).font(.caption).opacity(0.75); Amount(text: Money.text(shares[m.id] ?? 0, draft.currency), color: Theme.bg, size: 15) }
                            }.accessibilityElement(children: .combine)
                        }
                    }
                }
            }
        }
        .foregroundStyle(Theme.bg).padding(16).frame(maxWidth: .infinity, alignment: .leading)
        .background(Theme.ink, in: RoundedRectangle(cornerRadius: 20)).frame(maxWidth: 560).padding(.horizontal, 16)
        .frame(maxWidth: .infinity).background { Theme.bg.opacity(0.96).padding(.top, 24) }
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
                model.learn(from: draft)
                saved()
                if next.isEmpty { dismiss() } else { draft = next.removeFirst(); step = .check; fixing = false; details = false }
            } catch { problem = words(error, currency: draft.currency) }
        }
    }
}

struct Spinner: View {
    @State private var turning = false
    var body: some View {
        Circle().stroke(Theme.brandSoft, lineWidth: 4).overlay(Circle().trim(from: 0, to: 0.25).stroke(Theme.brand, style: StrokeStyle(lineWidth: 4, lineCap: .round)).rotationEffect(.degrees(turning ? 360 : 0)))
            .frame(width: 44, height: 44).animation(.linear(duration: 0.9).repeatForever(autoreverses: false), value: turning).onAppear { turning = true }.accessibilityHidden(true)
    }
}

extension UIImage {
    /// Upright and small enough to store, large enough to read.
    func receiptPhoto(longest: CGFloat = 2400, quality: CGFloat = 0.8) -> Data? {
        let scale = min(1, longest / max(size.width * self.scale, size.height * self.scale))
        let to = CGSize(width: size.width * self.scale * scale, height: size.height * self.scale * scale)
        let format = UIGraphicsImageRendererFormat()
        format.scale = 1
        return UIGraphicsImageRenderer(size: to, format: format).image { _ in draw(in: CGRect(origin: .zero, size: to)) }.jpegData(compressionQuality: quality)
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
