import SwiftUI
import TripSplitCore

struct GroupView: View {
    enum Tab: CaseIterable { case bills, settle, shopping, plan }
    enum Sheet: Identifiable {
        case newBill, bill(Bill), pick(Bill), edit, people, shopping(ShoppingItem), plan(Plan)
        var id: String {
            switch self {
            case .newBill: "new"; case .bill(let b): "bill\(b.id)"; case .pick(let b): "pick\(b.id)"; case .edit: "edit"; case .people: "people"
            case .shopping(let s): "shopping\(s.id)"; case .plan(let p): "plan\(p.id)"
            }
        }
    }
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let ref: GroupRef
    @State private var detail: TripDetail?
    @State private var me = 0
    @State private var tab = Tab.bills
    @State private var sheet: Sheet?
    @State private var deleting = false
    @State private var problem: String?

    var body: some View {
        Group {
            if let d = detail {
                List {
                    Section {
                        VStack(alignment: .leading, spacing: 10) {
                            HStack {
                                VStack(alignment: .leading) {
                                    Text(t("Spent together", "ใช้ไปทั้งหมด", "Brukt sammen")).font(.caption).foregroundStyle(.secondary)
                                    Text(Money.text(d.bills.reduce(0) { $0 + $1.total }, d.trip.currency)).font(.title2.weight(.semibold)).monospacedDigit()
                                }
                                Spacer()
                                Balance(net: d.net[me] ?? 0, currency: d.trip.currency)
                            }
                            Picker("", selection: $tab) {
                                Text(t("Bills", "บิล", "Regninger")).tag(Tab.bills)
                                Text(t("Settle", "เคลียร์เงิน", "Oppgjør")).tag(Tab.settle)
                                Text(t("Shopping", "ซื้อของ", "Handle")).tag(Tab.shopping)
                                Text(t("Plan", "แผน", "Plan")).tag(Tab.plan)
                            }.pickerStyle(.segmented).labelsHidden()
                        }
                    }.listRowBackground(Theme.card)
                    Group {
                        switch tab {
                        case .bills: bills(d)
                        case .settle: settle(d)
                        case .shopping: shopping(d)
                        case .plan: plans(d)
                        }
                    }.listRowBackground(Theme.card)
                }
                .refreshable { await load() }
            } else { ProgressView().frame(maxWidth: .infinity, maxHeight: .infinity) }
        }
        .paper()
        .navigationTitle(detail?.trip.name ?? "")
        .navigationBarTitleDisplayMode(.inline)
        .toolbar { if let d = detail { menu(d) } }
        .sheet(item: $sheet) { open($0) }
        .confirmationDialog(t("Delete this group and all its bills?", "ลบกลุ่มนี้และบิลทั้งหมด?", "Slette gruppen og alle regningene?"), isPresented: $deleting, titleVisibility: .visible) {
            Button(t("Delete", "ลบ", "Slett"), role: .destructive) { act({ try await $0.deleteTrip(ref.id) }) { await model.reload(); dismiss() } }
        }
        .problem($problem)
        .task {
            await load()
            switch ProcessInfo.processInfo.environment["DEMO"] {
            case "settle": tab = .settle
            case "bill": if let b = detail?.bills.last { sheet = .bill(b) }
            default: break
            }
        }
    }

    @ToolbarContentBuilder private func menu(_ d: TripDetail) -> some ToolbarContent {
        ToolbarItem(placement: .primaryAction) {
            Button {
                switch tab {
                case .shopping: sheet = .shopping(ShoppingItem())
                case .plan: sheet = .plan(Plan(day: String(BillDraft.stamp.string(from: Date()).prefix(10))))
                default: sheet = .newBill
                }
            } label: { Label(t("Add", "เพิ่ม", "Legg til"), systemImage: "plus") }
        }
        ToolbarItem(placement: .secondaryAction) { Button(t("People", "คนในกลุ่ม", "Personer"), systemImage: "person.2") { sheet = .people } }
        ToolbarItem(placement: .secondaryAction) { Button(t("Edit group", "แก้ไขกลุ่ม", "Rediger gruppe"), systemImage: "pencil") { sheet = .edit } }
        if ref.place == .server, let code = d.trip.inviteCode, let server = model.server {
            ToolbarItem(placement: .secondaryAction) { ShareLink(t("Invite friends", "ชวนเพื่อน", "Inviter venner"), item: server.invitation(code)) }
        }
        ToolbarItem(placement: .secondaryAction) { Button(t("Delete group", "ลบกลุ่ม", "Slett gruppe"), systemImage: "trash", role: .destructive) { deleting = true } }
    }

    @ViewBuilder private func open(_ s: Sheet) -> some View {
        if let d = detail, let book = model.book(ref.place) {
            let saved: () -> Void = { Task { await load(); await model.reload() } }
            switch s {
            case .newBill: BillEditor(book: book, detail: d, draft: BillDraft(paidBy: me, members: d.members.map(\.id), currency: d.trip.currency), canPick: ref.place == .server, saved: saved)
            case .bill(let b): BillEditor(book: book, detail: d, draft: BillDraft(b, members: d.members.map(\.id), currency: d.trip.currency), canPick: ref.place == .server, saved: saved)
            case .pick(let b): if let server = model.server { PickItems(server: server, trip: ref.id, bill: b, me: me, currency: d.trip.currency, saved: saved) }
            case .edit: GroupEditor(detail: d, place: ref.place) { _ in saved() }
            case .people: PeopleView(ref: ref, detail: d, me: me, saved: saved)
            case .shopping(let i): ShoppingEditor(item: i) { item in act { try await $0.save(item, trip: ref.id) } }
            case .plan(let p): PlanEditor(plan: p) { plan in act { try await $0.save(plan, trip: ref.id) } }
            }
        }
    }

    @ViewBuilder private func bills(_ d: TripDetail) -> some View {
        Section {
            if d.bills.isEmpty { Text(t("No bills yet. Tap + to add or scan one.", "ยังไม่มีบิล แตะ + เพื่อเพิ่มหรือสแกน", "Ingen regninger ennå. Trykk + for å legge til eller skanne.")).foregroundStyle(.secondary) }
            ForEach(d.bills) { b in
                Button { sheet = b.isClaiming ? .pick(b) : .bill(b) } label: {
                    HStack(spacing: 12) {
                        Image(systemName: b.kind.icon).foregroundStyle(Theme.teal).frame(width: 34, height: 34).background(Theme.mint, in: Circle())
                        VStack(alignment: .leading, spacing: 2) {
                            Text(b.title.isEmpty ? b.kind.word : b.title)
                            Text(b.isClaiming ? t("Pick what you had", "เลือกรายการของคุณ", "Velg det du hadde")
                                 : t("\(d.name(b.paidBy)) paid", "\(d.name(b.paidBy)) จ่าย", "\(d.name(b.paidBy)) betalte") + " · " + b.billAt.prefix(10))
                                .font(.caption).foregroundStyle(b.isClaiming ? AnyShapeStyle(Theme.teal) : AnyShapeStyle(.secondary))
                        }
                        Spacer()
                        VStack(alignment: .trailing, spacing: 2) {
                            Text(Money.text(b.total, d.trip.currency)).monospacedDigit()
                            if let mine = b.shares[me] { Text(t("You: ", "คุณ: ", "Du: ") + Money.text(mine, d.trip.currency)).font(.caption).monospacedDigit().foregroundStyle(.secondary) }
                        }
                    }.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .swipeActions { Button(t("Delete", "ลบ", "Slett"), role: .destructive) { act { try await $0.deleteBill(b.id, trip: ref.id) } } }
            }
        }
    }

    @ViewBuilder private func settle(_ d: TripDetail) -> some View {
        Section(t("Who pays whom", "ใครโอนให้ใคร", "Hvem betaler hvem")) {
            if d.transfers.isEmpty { Label(t("Everything is settled", "เคลียร์ครบแล้ว", "Alt er gjort opp"), systemImage: "checkmark.circle").foregroundStyle(Theme.plus) }
            ForEach(d.transfers) { x in
                HStack {
                    Text("\(d.name(x.from)) → \(d.name(x.to))")
                    Spacer()
                    Text(Money.text(x.amount, d.trip.currency)).monospacedDigit().fontWeight(.semibold)
                    Button(t("Paid", "จ่ายแล้ว", "Betalt")) { act { try await $0.pay(x, trip: ref.id) } }.buttonStyle(.bordered).controlSize(.small)
                }
            }
        }
        if !d.payments.isEmpty {
            Section(t("Payments", "รายการที่จ่ายแล้ว", "Betalinger")) {
                ForEach(d.payments) { p in
                    HStack { Text("\(d.name(p.fromUser)) → \(d.name(p.toUser))"); Spacer(); Text(Money.text(p.amount, d.trip.currency)).monospacedDigit() }
                        .swipeActions { Button(t("Undo", "ยกเลิก", "Angre"), role: .destructive) { act { try await $0.deletePayment(p.id, trip: ref.id) } } }
                }
            }
        }
        Section(t("Balance", "ยอดของแต่ละคน", "Saldo")) {
            ForEach(d.members) { m in
                let net = d.net[m.id] ?? 0
                HStack { Avatar(name: m.shown); Text(m.shown); Spacer(); Text(Money.text(net, d.trip.currency)).monospacedDigit().foregroundStyle(net < 0 ? Theme.minus : net > 0 ? Theme.plus : .secondary) }
            }
        }
    }

    @ViewBuilder private func shopping(_ d: TripDetail) -> some View {
        Section {
            if d.shopping.isEmpty { Text(t("Nothing to buy", "ยังไม่มีของที่ต้องซื้อ", "Ingenting å kjøpe")).foregroundStyle(.secondary) }
            ForEach(d.shopping) { i in
                HStack {
                    Button { act { try await $0.tick(i.id, done: i.done == 0, trip: ref.id) } } label: { Image(systemName: i.done == 1 ? "checkmark.circle.fill" : "circle").font(.title3) }
                        .buttonStyle(.plain).foregroundStyle(Theme.teal).accessibilityLabel(t("Bought", "ซื้อแล้ว", "Kjøpt"))
                    Button { sheet = .shopping(i) } label: {
                        HStack {
                            VStack(alignment: .leading) {
                                Text(i.name).strikethrough(i.done == 1)
                                let more = [i.qty, i.store].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · ")
                                if !more.isEmpty { Text(more).font(.caption).foregroundStyle(.secondary) }
                            }
                            Spacer()
                            if let p = i.price, p > 0 { Text(Money.text(p, d.trip.currency)).monospacedDigit() }
                        }.contentShape(Rectangle())
                    }.buttonStyle(.plain)
                }
                .swipeActions { Button(t("Delete", "ลบ", "Slett"), role: .destructive) { act { try await $0.deleteShopping(i.id, trip: ref.id) } } }
            }
        }
    }

    @ViewBuilder private func plans(_ d: TripDetail) -> some View {
        Section {
            if d.plans.isEmpty { Text(t("No plans yet", "ยังไม่มีแผน", "Ingen planer ennå")).foregroundStyle(.secondary) }
            ForEach(d.plans) { p in
                Button { sheet = .plan(p) } label: {
                    HStack {
                        VStack(alignment: .leading) {
                            Text(p.title)
                            Text([p.day, p.time ?? ""].filter { !$0.isEmpty }.joined(separator: " ")).font(.caption).foregroundStyle(.secondary)
                        }
                        Spacer()
                        if let c = p.estCost, c > 0 { Text(Money.text(c, d.trip.currency)).monospacedDigit().foregroundStyle(.secondary) }
                    }.contentShape(Rectangle())
                }
                .buttonStyle(.plain)
                .swipeActions { Button(t("Delete", "ลบ", "Slett"), role: .destructive) { act { try await $0.deletePlan(p.id, trip: ref.id) } } }
            }
        }
    }

    private func load() async {
        guard let book = model.book(ref.place) else { return }
        do { me = try await book.me(); detail = try await book.detail(ref.id) }
        catch is CancellationError {}
        catch { problem = words(error) }
    }
    private func act(_ what: @escaping (any Book) async throws -> Void) { act(what) { await load(); await model.reload() } }
    private func act(_ what: @escaping (any Book) async throws -> Void, then: @escaping () async -> Void) {
        guard let book = model.book(ref.place) else { return }
        Task { do { try await what(book); await then() } catch { problem = words(error) } }
    }
}

struct PeopleView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let ref: GroupRef
    let detail: TripDetail
    let me: Int
    let saved: () -> Void
    @State private var members: [Member] = []
    @State private var name = ""
    @State private var problem: String?
    var body: some View {
        NavigationStack {
            List {
                Section {
                    ForEach(members) { m in
                        HStack { Avatar(name: m.shown); Text(m.name); if m.id == me { Text(t("(you)", "(คุณ)", "(deg)")).foregroundStyle(.secondary) } }
                            .swipeActions { if m.id != me { Button(t("Remove", "เอาออก", "Fjern"), role: .destructive) { change { try await $0.removeMember(m.id, trip: ref.id) } } } }
                    }
                    if ref.place == .phone {
                        HStack {
                            TextField(t("Add person", "เพิ่มคน", "Legg til person"), text: $name)
                            Button(t("Add", "เพิ่ม", "Legg til")) {
                                let n = name.trimmingCharacters(in: .whitespaces)
                                name = ""
                                change { _ in try await model.phone?.add(member: n, trip: ref.id) }
                            }.disabled(name.trimmingCharacters(in: .whitespaces).isEmpty)
                        }
                    }
                } footer: { if ref.place == .server { Text(t("Invite people with the link in the group's menu.", "ชวนเพื่อนด้วยลิงก์ในเมนูของกลุ่ม", "Inviter med lenken i gruppens meny.")) } }
            }
            .paper()
            .navigationTitle(t("People", "คนในกลุ่ม", "Personer")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Done", "เสร็จ", "Ferdig")) { dismiss() } } }
            .problem($problem)
            .onAppear { members = detail.members }
        }
    }
    private func change(_ what: @escaping (any Book) async throws -> Void) {
        guard let book = model.book(ref.place) else { return }
        Task { do { try await what(book); members = try await book.detail(ref.id).members; saved() } catch { problem = words(error) } }
    }
}

/// Everyone taps what they had themselves.
struct PickItems: View {
    @Environment(\.dismiss) private var dismiss
    let server: ServerBook
    let trip: Int
    @State var bill: Bill
    let me: Int
    let currency: String
    let saved: () -> Void
    @State private var problem: String?
    var body: some View {
        NavigationStack {
            List {
                Section(t("Tap what you had", "แตะรายการที่คุณกิน/ใช้", "Trykk på det du hadde")) {
                    ForEach(bill.items) { i in
                        let on = i.shares.contains(me)
                        Button { run { try await server.claim(i.id, on: !on) } } label: {
                            HStack {
                                Image(systemName: on ? "checkmark.circle.fill" : "circle").foregroundStyle(Theme.teal)
                                Text(i.name)
                                Spacer()
                                if !i.shares.isEmpty { Label("\(i.shares.count)", systemImage: "person").font(.caption).foregroundStyle(.secondary) }
                                Text(Money.text(i.price, currency)).monospacedDigit()
                            }.contentShape(Rectangle())
                        }.buttonStyle(.plain)
                    }
                }
                if bill.createdBy == me || bill.paidBy == me {
                    Button(t("Everyone has picked", "ทุกคนเลือกครบแล้ว", "Alle har valgt")) { run(close: true) { try await server.finishClaiming(bill.id) } }
                }
            }
            .paper()
            .navigationTitle(bill.title).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Done", "เสร็จ", "Ferdig")) { dismiss() } } }
            .problem($problem)
        }
    }
    private func run(close: Bool = false, _ what: @escaping () async throws -> Void) {
        Task {
            do {
                try await what()
                if let new = try await server.detail(trip).bills.first(where: { $0.id == bill.id }) { bill = new }
                saved()
                if close { dismiss() }
            } catch { problem = words(error) }
        }
    }
}

struct ShoppingEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State var item: ShoppingItem
    let save: (ShoppingItem) -> Void
    var body: some View {
        NavigationStack {
            Form {
                TextField(t("What to buy", "ซื้ออะไร", "Hva skal kjøpes"), text: $item.name)
                TextField(t("How many", "จำนวน", "Antall"), text: text(\.qty))
                TextField(t("Shop", "ร้าน", "Butikk"), text: text(\.store))
                LabeledContent(t("Price", "ราคา", "Pris")) { AmountField(title: "0", value: $item.price) }
            }
            .paper()
            .toolbar { SaveBar(disabled: item.name.trimmingCharacters(in: .whitespaces).isEmpty) { save(item) } }
        }.presentationDetents([.medium, .large])
    }
    private func text(_ k: WritableKeyPath<ShoppingItem, String?>) -> Binding<String> { Binding(get: { item[keyPath: k] ?? "" }, set: { item[keyPath: k] = $0 }) }
}

struct PlanEditor: View {
    @Environment(\.dismiss) private var dismiss
    @State var plan: Plan
    let save: (Plan) -> Void
    var body: some View {
        NavigationStack {
            Form {
                TextField(t("What", "ทำอะไร", "Hva"), text: $plan.title)
                DatePicker(t("When", "เมื่อไหร่", "Når"), selection: Binding(
                    get: { BillDraft.stamp.date(from: "\(plan.day)T\(plan.time.flatMap { $0.isEmpty ? nil : $0 } ?? "12:00")") ?? Date() },
                    set: { let s = BillDraft.stamp.string(from: $0); plan.day = String(s.prefix(10)); plan.time = String(s.suffix(5)) }))
                LabeledContent(t("Expected cost", "งบประมาณ", "Forventet pris")) { AmountField(title: "0", value: $plan.estCost) }
                TextField(t("Note", "โน้ต", "Notat"), text: Binding(get: { plan.note ?? "" }, set: { plan.note = $0 }), axis: .vertical)
            }
            .paper()
            .toolbar { SaveBar(disabled: plan.title.trimmingCharacters(in: .whitespaces).isEmpty) { save(plan) } }
        }.presentationDetents([.medium, .large])
    }
}

/// Cancel and Save on top of a small sheet.
struct SaveBar: ToolbarContent {
    @Environment(\.dismiss) private var dismiss
    let disabled: Bool
    let save: () -> Void
    var body: some ToolbarContent {
        ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "ยกเลิก", "Avbryt")) { dismiss() } }
        ToolbarItem(placement: .confirmationAction) { Button(t("Save", "บันทึก", "Lagre")) { save(); dismiss() }.disabled(disabled) }
    }
}
