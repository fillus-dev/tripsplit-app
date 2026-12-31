import SwiftUI
import TripSplitCore

@main struct TripSplitApp: App {
    @UIApplicationDelegateAdaptor private var delegate: Delegate
    @AppStorage(Words.setting) private var language = ""
    var body: some Scene {
        WindowGroup {
            GroupsView().id(language)  // everything is drawn again in the new language
                .environment(delegate.model).tint(Theme.brand)
        }
    }
}

struct GroupsView: View {
    enum Sheet: String, Identifiable { case new, settings, paywall, join; var id: String { rawValue } }
    struct Link: Identifiable { let id: String }
    @Environment(AppModel.self) private var model
    @State private var path: [GroupRef] = []
    @State private var sheet: Sheet?

    private var trips: [TripSummary] { model.phoneTrips + model.sharedTrips + model.serverTrips }

    var body: some View {
        @Bindable var model = model
        NavigationStack(path: $path) {
            Page(title: "FillSplit") {} right: {
                RoundButton(icon: "gearshape.fill", label: t("Settings", "ตั้งค่า", "Innstillinger")) { sheet = .settings }
            } content: {
                if trips.isEmpty { welcome } else { groups }
            }
            .refreshable { await model.reload() }
            .toolbar(.hidden, for: .navigationBar)
            .navigationDestination(for: GroupRef.self) { GroupView(ref: $0).id($0) }
            .problem($model.problem)
            .sheet(item: $sheet) { s in
                switch s {
                case .new: GroupEditor { path = [$0] }
                case .settings: SettingsView()
                case .paywall: PaywallView()
                case .join: JoinView { path = [$0] }
                }
            }
            .sheet(item: Binding(get: { model.joining.map(Link.init) }, set: { if $0 == nil { model.joining = nil } })) { link in JoinView(secret: link.id) { path = [$0] } }
            .onOpenURL { url in
                sheet = nil
                if !model.open(url) { model.problem = t("That is not an invitation link", "นี่ไม่ใช่ลิงก์เชิญ", "Det er ikke en invitasjonslenke") }
            }
            .onChange(of: model.opening, initial: true) { if let ref = model.opening { sheet = nil; path = [ref]; model.opening = nil } }
            .onChange(of: model.news) { Task { await model.reload() } }
        }
        .task {
            await demo()
            await model.reload()
        }
    }

    // MARK: No groups yet

    private var welcome: some View {
        VStack(alignment: .leading, spacing: 18) {
            Text(t("Split the bill without the maths", "หารบิลกัน ไม่ต้องคิดเลขเอง", "Del regningen uten hoderegning"))
                .font(.display(34)).fixedSize(horizontal: false, vertical: true).padding(.top, 36)
            Text(t("For a trip, a home or dinner with friends.", "ใช้กับทริป บ้าน หรือมื้อเย็นกับเพื่อน", "For turen, hjemmet eller middag med venner.")).foregroundStyle(Theme.ink2)
            VStack(alignment: .leading, spacing: 14) {
                promise("camera.fill", TripSplitCore.Category.food.color, t("Take a photo of the receipt", "ถ่ายรูปใบเสร็จ", "Ta bilde av kvitteringen"))
                promise("hand.tap.fill", TripSplitCore.Category.drink.color, t("Tap who had what", "แตะว่าใครกินอะไร", "Trykk på hvem som hadde hva"))
                promise("arrow.left.arrow.right", TripSplitCore.Category.transport.color, t("See who pays whom", "ดูว่าใครโอนให้ใคร", "Se hvem som betaler hvem"))
            }.card(18)
            Button { sheet = .new } label: { Label(t("Make a group", "สร้างกลุ่ม", "Lag en gruppe"), systemImage: "plus") }.buttonStyle(.main)
            joinButton
        }
    }
    @ViewBuilder private var joinButton: some View {
        if model.shared != nil { Button { sheet = .join } label: { Label(t("Join with a link", "เข้ากลุ่มด้วยลิงก์", "Bli med via lenke"), systemImage: "link") }.buttonStyle(.ghost) }
    }
    private func promise(_ icon: String, _ color: Color, _ text: String) -> some View {
        HStack(spacing: 14) { Tile(icon: icon, color: color); Text(text).font(.body.weight(.medium)) }
    }

    // MARK: The groups

    @ViewBuilder private var groups: some View {
        let sums = Dictionary(grouping: trips, by: \.currency).mapValues { $0.reduce(0) { $0 + $1.myNet } }
            .sorted { (abs($0.value), $1.key) > (abs($1.value), $0.key) }
        if let main = sums.first { StatusCard(net: main.value, currency: main.key, label: t("Across all your groups", "รวมทุกกลุ่ม", "I alle gruppene dine")) }
        let others = sums.dropFirst().filter { $0.value != 0 }
        if !others.isEmpty { Text(others.map { signed($0.value, $0.key) }.joined(separator: "   ")).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink2).padding(.horizontal, 4) }
        section(model.server == nil && model.sharedTrips.isEmpty ? t("My groups", "กลุ่มของฉัน", "Mine grupper") : t("On this phone", "ในเครื่องนี้", "På denne telefonen"), .phone, model.phoneTrips)
        section(t("Shared with friends", "แชร์กับเพื่อน", "Delt med venner"), .shared, model.sharedTrips)
        section(t("On your server", "บนเซิร์ฟเวอร์ของคุณ", "På serveren din"), .server, model.serverTrips)
        Button { sheet = .new } label: { Label(t("New group", "กลุ่มใหม่", "Ny gruppe"), systemImage: "plus") }.buttonStyle(.ghost).padding(.top, 4)
        joinButton
    }

    @ViewBuilder private func section(_ title: String, _ place: Place, _ trips: [TripSummary]) -> some View {
        if !trips.isEmpty {
            Heading(text: title, more: "\(trips.count)")
            Rows(items: trips) { trip in
                Button { path = [GroupRef(place: place, id: trip.id)] } label: {
                    Line(title: trip.name, sub: trip.members.map(\.shown).joined(separator: ", ")) { GroupTile(emoji: trip.emoji) } end: {
                        VStack(alignment: .trailing, spacing: 1) {
                            if trip.myNet == 0 { Image(systemName: "checkmark").fontWeight(.bold).foregroundStyle(Theme.ink3) } else { Amount(text: signed(trip.myNet, trip.currency), color: Theme.net(trip.myNet)) }
                            Text(trip.myNet > 0 ? t("you get", "ได้คืน", "du får") : trip.myNet < 0 ? t("you owe", "ต้องจ่าย", "du skylder") : t("settled", "เคลียร์แล้ว", "oppgjort"))
                                .font(.footnote).foregroundStyle(Theme.ink3)
                        }
                    }
                }.buttonStyle(RowButtonStyle())
            }
        }
    }

    /// Invented groups, for pictures of the app. Only with DEMO in the environment, in a folder that is thrown away.
    private func demo() async {
        guard let screen = ProcessInfo.processInfo.environment["DEMO"], let book = model.phone else { return }
        do {
            let id = try await book.save(TripDraft(name: "Lofoten", emoji: "✈️", currency: "NOK"), trip: nil)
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
            var c = BillDraft(paidBy: ids[0], members: ids, currency: "NOK", at: Date(timeIntervalSinceNow: -86400))
            c.title = "Cabin"; c.category = .stay; c.total = 210000
            try await book.save(c, in: d)
            try await book.save(ShoppingItem(name: "Coffee", qty: "2", store: "Fjord Mat", price: 7490), trip: id)
            try await book.save(ShoppingItem(name: "Firewood"), trip: id)
            try await book.save(ShoppingItem(name: "Bread", done: 1), trip: id)
            try await book.save(Plan(day: "2027-01-02", time: "09:30", title: "Ferry to Moskenes", estCost: 62400), trip: id)
            try await book.save(Plan(day: "2027-01-02", time: "13:00", title: "Hike to Reinebringen"), trip: id)
            try await book.save(Plan(day: "2027-01-03", time: "18:00", title: "Dinner in Å"), trip: id)
            let home = try await book.save(TripDraft(name: "Home", emoji: "🏠", currency: "NOK", kind: .home), trip: nil)
            for n in ["Kim", "Liv"] { try await book.add(member: n, trip: home) }
            d = try await book.detail(home)
            var e = BillDraft(paidBy: d.members[1].id, members: d.members.map(\.id), currency: "NOK")
            e.title = "Internet"; e.category = .home; e.total = 59900
            try await book.save(e, in: d)
            switch screen {
            case "groups": break
            case "paywall", "settings", "new", "join": sheet = Sheet(rawValue: screen)
            default: path = [GroupRef(place: .phone, id: id)]
            }
        } catch { model.problem = words(error) }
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
    /// -1 is the name of the group, then the people.
    @FocusState private var typing: Int?
    @State private var to = Place.phone
    @State private var busy = false
    @State private var problem: String?

    init(detail: TripDetail? = nil, place: Place = .phone, done: @escaping (GroupRef) -> Void) {
        self.detail = detail; self.place = place; self.done = done
        if let trip = detail?.trip { _draft = State(initialValue: TripDraft(name: trip.name, emoji: trip.emoji ?? "👥", currency: trip.currency, kind: trip.kind ?? .group)) }
    }

    private var ready: Bool { !busy && !clean(draft.name).isEmpty && (detail != nil || to == .server || !clean(names[0]).isEmpty) }

    var body: some View {
        SheetPage(title: detail == nil ? t("New group", "กลุ่มใหม่", "Ny gruppe") : t("Edit group", "แก้ไขกลุ่ม", "Rediger gruppe")) {
            HStack(spacing: 8) { ForEach(Kind.allCases, id: \.self, content: kind) }
            Labeled(label: t("Name of the group", "ชื่อกลุ่ม", "Navn på gruppen")) { TextField(t("Lofoten 2027", "ทริปเชียงใหม่", "Lofoten 2027"), text: $draft.name).submitLabel(.next).focused($typing, equals: -1).onSubmit { typing = detail == nil && to != .server ? 0 : nil }.input() }
            if detail?.bills.isEmpty ?? true { Labeled(label: t("Currency", "สกุลเงิน", "Valuta")) { CurrencyField(currency: $draft.currency) } }
            if detail == nil {
                if model.shared != nil || model.server != nil {
                    Labeled(label: t("Who can see it", "ใครเห็นกลุ่มนี้", "Hvem kan se den")) {
                        Segments(options: places, chosen: $to)
                    }
                    if to == .shared { Note(text: t("You get a link to send. Everything is encrypted, and only those with the link can read it.", "คุณจะได้ลิงก์ไว้ส่งให้เพื่อน ข้อมูลเข้ารหัสทั้งหมด อ่านได้เฉพาะคนที่มีลิงก์", "Du får en lenke å sende. Alt er kryptert, og bare de med lenken kan lese det."), icon: "lock.fill", info: true) }
                    if to == .server { Note(text: t("Shared groups live on your server. You invite people with a link.", "กลุ่มที่แชร์อยู่บนเซิร์ฟเวอร์ของคุณ ชวนเพื่อนด้วยลิงก์", "Delte grupper ligger på serveren din. Du inviterer med en lenke."), icon: "link", info: true) }
                }
                if to != .server {
                    Labeled(label: t("People", "คนในกลุ่ม", "Personer")) {
                        ForEach(names.indices, id: \.self) { i in
                            HStack(spacing: 10) {
                                Avatar(member: Member(id: i + 1, name: clean(names[i]).isEmpty ? "?" : names[i]))
                                TextField(i == 0 ? t("Your name", "ชื่อคุณ", "Navnet ditt") : t("Name", "ชื่อ", "Navn"), text: $names[i]).textContentType(i == 0 ? .givenName : nil)
                                    .submitLabel(i + 1 < names.count ? .next : .done).focused($typing, equals: i).onSubmit { typing = i + 1 < names.count ? i + 1 : nil }.input()
                            }
                        }
                        Button { names.append(""); typing = names.count - 1 } label: { Label(t("Add person", "เพิ่มคน", "Legg til person"), systemImage: "plus") }.buttonStyle(LinkButtonStyle())
                    }
                }
            }
        } bottom: {
            Button(detail == nil ? t("Make the group", "สร้างกลุ่ม", "Lag gruppen") : t("Save", "บันทึก", "Lagre")) { save() }.buttonStyle(.main).disabled(!ready)
        }
        .problem($problem)
    }

    private var places: [(Place, String)] {
        var all: [(Place, String)] = [(.phone, t("Only this phone", "เฉพาะเครื่องนี้", "Bare denne telefonen"))]
        if model.shared != nil { all.append((.shared, t("Shared with friends", "แชร์กับเพื่อน", "Delt med venner"))) }
        if model.server != nil { all.append((.server, t("On your server", "บนเซิร์ฟเวอร์ของคุณ", "På serveren din"))) }
        return all
    }
    private func kind(_ k: Kind) -> some View {
        let on = draft.kind == k
        return Button { draft.kind = k; draft.emoji = k.emoji } label: {
            VStack(spacing: 8) { GroupTile(emoji: k.emoji); Text(k.word).font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink) }
                .frame(maxWidth: .infinity).padding(.vertical, 14).background(on ? Theme.brandSoft : Theme.card, in: RoundedRectangle(cornerRadius: 14))
                .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(on ? Theme.brand : Theme.line, lineWidth: on ? 2 : 1.5)).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    }

    private func clean(_ s: String) -> String { s.trimmingCharacters(in: .whitespacesAndNewlines) }
    private func save() {
        busy = true
        Task {
            defer { busy = false }
            do {
                let to = detail != nil ? place : self.to, people = names.map(clean).filter { !$0.isEmpty }
                guard let book = model.book(to) else { return }
                draft.name = clean(draft.name)
                if detail == nil, to == .shared, let shared = model.shared {
                    let id = try await shared.create(draft, names: people)
                    dismiss()
                    done(GroupRef(place: to, id: id))
                    await model.joined()
                    return
                }
                let id = try await book.save(draft, trip: detail?.trip.id)
                if detail == nil, to == .phone { for n in people { try await book.add(member: n, trip: id) } }
                await model.reload()
                dismiss()
                done(GroupRef(place: to, id: id))
            } catch { problem = words(error) }
        }
    }
}
