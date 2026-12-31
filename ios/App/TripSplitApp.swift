import SwiftUI
import TripSplitCore

@main struct TripSplitApp: App {
    @State private var model = AppModel()
    var body: some Scene {
        WindowGroup {
            GroupsView().environment(model).tint(Theme.teal)
        }
    }
}

struct GroupsView: View {
    @Environment(AppModel.self) private var model
    @State private var path: [GroupRef] = []
    @State private var adding = false
    @State private var settings = false
    @State private var demoPaywall = false

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $path) {
            List {
                section(t("On this phone", "ในเครื่องนี้", "På denne telefonen"), .phone, model.phoneTrips)
                if model.server != nil { section(t("Shared with friends", "แชร์กับเพื่อน", "Delt med venner"), .server, model.serverTrips) }
            }
            .paper()
            .overlay {
                if model.phoneTrips.isEmpty && model.serverTrips.isEmpty {
                    ContentUnavailableView {
                        Label(t("No groups yet", "ยังไม่มีกลุ่ม", "Ingen grupper ennå"), systemImage: "person.3")
                    } description: {
                        Text(t("Make a group for a trip or a home, then add bills.", "สร้างกลุ่มสำหรับทริปหรือบ้าน แล้วเพิ่มบิลได้เลย", "Lag en gruppe for en tur eller et hjem, og legg til regninger."))
                    } actions: {
                        Button(t("New group", "กลุ่มใหม่", "Ny gruppe")) { adding = true }.buttonStyle(.borderedProminent)
                    }
                }
            }
            .navigationTitle("FillSplit")
            .navigationDestination(for: GroupRef.self) { GroupView(ref: $0) }
            .toolbar {
                ToolbarItem(placement: .topBarLeading) { Button { settings = true } label: { Label(t("Settings", "ตั้งค่า", "Innstillinger"), systemImage: "gearshape") } }
                ToolbarItem(placement: .primaryAction) { Button { adding = true } label: { Label(t("New group", "กลุ่มใหม่", "Ny gruppe"), systemImage: "plus") } }
            }
            .refreshable { await model.reload() }
            .sheet(isPresented: $adding) { GroupEditor { path = [$0] } }
            .sheet(isPresented: $settings) { SettingsView() }
            .sheet(isPresented: $demoPaywall) { PaywallView() }
        }
        .problem($model.problem)
        .task {
            await demo()
            await model.reload()
        }
    }

    @ViewBuilder private func section(_ title: String, _ place: Place, _ trips: [TripSummary]) -> some View {
        if !trips.isEmpty {
            Section(title) {
                ForEach(trips) { trip in
                    NavigationLink(value: GroupRef(place: place, id: trip.id)) {
                        HStack(spacing: 12) {
                            Text(trip.emoji ?? "👥").font(.title2)
                            VStack(alignment: .leading, spacing: 2) {
                                Text(trip.name).font(.headline)
                                Text(trip.members.map(\.shown).joined(separator: ", ")).font(.caption).foregroundStyle(.secondary).lineLimit(1)
                            }
                            Spacer()
                            Balance(net: trip.myNet, currency: trip.currency)
                        }
                    }
                }
            }
            .listRowBackground(Theme.card)
        }
    }

    /// Invented groups, for pictures of the app. Only with DEMO in the environment, in a folder that is thrown away.
    private func demo() async {
        guard let screen = ProcessInfo.processInfo.environment["DEMO"], let book = model.phone else { return }
        do {
            let id = try await book.save(TripDraft(name: "Lofoten", emoji: "🏔️", currency: "NOK"), trip: nil)
            for n in ["Kim", "Ada", "Bo"] { try await book.add(member: n, trip: id) }
            var d = try await book.detail(id)
            let ids = d.members.map(\.id)
            var a = BillDraft(paidBy: ids[0], members: ids, currency: "NOK")
            a.title = "Fjord Mat"; a.mode = .items
            a.items = [.init(name: "Fish soup", price: 18900, shares: [ids[0]]), .init(name: "Pizza", price: 23900, shares: [ids[1], ids[2]]), .init(name: "Water", price: 4500, shares: ids)]
            try await book.save(a, in: d)
            var b = BillDraft(paidBy: ids[1], members: ids, currency: "NOK")
            b.title = "Ferry"; b.category = .transport; b.total = 62400
            try await book.save(b, in: d)
            try await book.save(ShoppingItem(name: "Coffee", store: "Fjord Mat", price: 7490), trip: id)
            d = try await book.detail(id)
            if screen != "groups" && screen != "paywall" { path = [GroupRef(place: .phone, id: id)] }
            if screen == "paywall" { demoPaywall = true }
        } catch { model.problem = words(error) }
    }
}

struct Balance: View {
    let net: Int
    let currency: String
    var body: some View {
        VStack(alignment: .trailing, spacing: 1) {
            if net == 0 {
                Text(t("Settled", "เคลียร์แล้ว", "Gjort opp")).font(.caption).foregroundStyle(.secondary)
            } else {
                Text(net > 0 ? t("You get", "ได้คืน", "Du får") : t("You owe", "ต้องจ่าย", "Du skylder")).font(.caption2).foregroundStyle(.secondary)
                Text(Money.text(abs(net), currency)).font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(net > 0 ? Theme.plus : Theme.minus)
            }
        }
    }
}

struct GroupEditor: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    var detail: TripDetail?
    var place = Place.phone
    let done: (GroupRef) -> Void
    @State private var draft = TripDraft()
    @State private var names = ["", ""]
    @State private var shared = false
    @State private var busy = false
    @State private var problem: String?

    init(detail: TripDetail? = nil, place: Place = .phone, done: @escaping (GroupRef) -> Void) {
        self.detail = detail; self.place = place; self.done = done
        if let trip = detail?.trip { _draft = State(initialValue: TripDraft(name: trip.name, emoji: trip.emoji ?? "👥", currency: trip.currency, kind: trip.kind ?? .group)) }
    }

    var body: some View {
        NavigationStack {
            Form {
                Section {
                    TextField(t("Name", "ชื่อกลุ่ม", "Navn"), text: $draft.name)
                    Picker(t("Type", "ประเภท", "Type"), selection: $draft.kind) { ForEach(Kind.allCases, id: \.self) { Text("\($0.emoji) \($0.word)").tag($0) } }
                        .onChange(of: draft.kind) { draft.emoji = draft.kind.emoji }
                    Picker(t("Currency", "สกุลเงิน", "Valuta"), selection: $draft.currency) { ForEach(Money.currencies, id: \.self) { Text($0) } }
                        .disabled(!(detail?.bills.isEmpty ?? true))
                }
                if detail == nil {
                    if model.server != nil {
                        Section {
                            Toggle(t("Share with friends", "แชร์กับเพื่อน", "Del med venner"), isOn: $shared)
                        } footer: { Text(t("Shared groups live on your server. You invite people with a link.", "กลุ่มที่แชร์อยู่บนเซิร์ฟเวอร์ของคุณ ชวนเพื่อนด้วยลิงก์", "Delte grupper ligger på serveren din. Du inviterer med en lenke.")) }
                    }
                    if !shared {
                        Section(t("People", "คนในกลุ่ม", "Personer")) {
                            ForEach(names.indices, id: \.self) { i in
                                TextField(i == 0 ? t("Your name", "ชื่อคุณ", "Navnet ditt") : t("Name", "ชื่อ", "Navn"), text: $names[i]).textContentType(i == 0 ? .givenName : nil)
                            }
                            Button(t("Add person", "เพิ่มคน", "Legg til person"), systemImage: "plus") { names.append("") }
                        }
                    }
                }
            }
            .paper()
            .navigationTitle(detail == nil ? t("New group", "กลุ่มใหม่", "Ny gruppe") : t("Edit group", "แก้ไขกลุ่ม", "Rediger gruppe"))
            .navigationBarTitleDisplayMode(.inline)
            .toolbar {
                ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "ยกเลิก", "Avbryt")) { dismiss() } }
                ToolbarItem(placement: .confirmationAction) { Button(t("Save", "บันทึก", "Lagre")) { save() }.disabled(busy || clean(draft.name).isEmpty || (detail == nil && !shared && clean(names[0]).isEmpty)) }
            }
            .problem($problem)
        }
    }

    private func clean(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
    private func save() {
        busy = true
        Task {
            defer { busy = false }
            do {
                let to: Place = detail != nil ? place : shared ? .server : .phone
                guard let book = model.book(to) else { return }
                draft.name = clean(draft.name)
                let id = try await book.save(draft, trip: detail?.trip.id)
                if detail == nil, to == .phone, let phone = model.phone { for n in names.map(clean) where !n.isEmpty { try await phone.add(member: n, trip: id) } }
                await model.reload()
                dismiss()
                done(GroupRef(place: to, id: id))
            } catch { problem = words(error) }
        }
    }
}
