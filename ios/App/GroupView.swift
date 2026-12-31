import SwiftUI
import TripSplitCore

struct GroupView: View {
    enum Tab: String, CaseIterable {
        case bills, settle, shopping, plan
        var word: String {
            switch self {
            case .bills: t("Bills", "บิล", "Regninger"); case .settle: t("Settle", "เคลียร์", "Oppgjør")
            case .shopping: t("Shopping", "ซื้อของ", "Handle"); case .plan: t("Plan", "แผน", "Plan")
            }
        }
        var icon: String { switch self { case .bills: "doc.text"; case .settle: "arrow.left.arrow.right"; case .shopping: "cart"; case .plan: "calendar" } }
    }
    enum Sheet: Identifiable {
        case bill(Bill), pick(Bill), more, edit, people, share, notifications, link, leave, delete, shopping(ShoppingItem), plan(Plan)
        var id: String {
            switch self {
            case .bill(let b): "bill\(b.id)"; case .pick(let b): "pick\(b.id)"; case .more: "more"; case .edit: "edit"; case .people: "people"; case .delete: "delete"
            case .share: "share"; case .notifications: "notifications"; case .link: "link"; case .leave: "leave"
            case .shopping(let s): "shopping\(s.id)"; case .plan(let p): "plan\(p.id)"
            }
        }
    }
    /// The editor covers the whole screen.
    struct Editing: Identifiable { let id = UUID(); var bill: Bill? }

    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @Environment(\.scenePhase) private var phase
    /// Changes when the group goes to friends, or gets a new link.
    @State var ref: GroupRef
    @State private var link: URL?
    @State private var detail: TripDetail?
    @State private var me = 0
    @State private var tab = Tab.bills
    @State private var sheet: Sheet?
    @State private var editing: Editing?
    /// Opens when the sheet has gone.
    @State private var after: (() -> Void)?
    @State private var problem: String?

    var body: some View {
        Page(title: detail?.trip.name ?? "") {
            RoundButton(icon: "chevron.left", label: t("Back", "กลับ", "Tilbake")) { dismiss() }
        } right: {
            if detail != nil { RoundButton(icon: "ellipsis", label: t("More", "เพิ่มเติม", "Mer")) { sheet = .more } }
        } content: {
            if let d = detail {
                switch tab {
                case .bills: bills(d)
                case .settle: settle(d)
                case .shopping: shopping(d)
                case .plan: plans(d)
                }
            } else { ProgressView().tint(Theme.brand).frame(maxWidth: .infinity).padding(.top, 120) }
        }
        .refreshable { await load() }
        .safeAreaInset(edge: .bottom, spacing: 0) { bar }
        .toolbar(.hidden, for: .navigationBar)
        .problem($problem)
        // The link may come after the sheet has opened. Named here, it is drawn again then.
        .sheet(item: $sheet, onDismiss: { after?(); after = nil }) { [link] in open($0, link: link) }
        .fullScreenCover(item: $editing) { e in
            if let d = detail, let book = model.book(ref.place) {
                let ids = d.members.map(\.id)
                BillEditor(book: book, detail: d, me: me, draft: e.bill.map { BillDraft($0, members: ids, currency: d.trip.currency) } ?? BillDraft(paidBy: me, members: ids, currency: d.trip.currency),
                           canPick: ref.place == .server, saved: saved)
            }
        }
        .task(id: phase) { await watch() }
        .onChange(of: model.news) { Task { await load() } }
        .task {
            await load()
            switch ProcessInfo.processInfo.environment["DEMO"] {
            case "bill": if let b = detail?.bills.first(where: { $0.items.count > 1 }) { sheet = .bill(b) }
            case "photo", "scan", "receipt": editing = Editing()
            case "check", "split": editing = Editing(bill: detail?.bills.first { $0.items.count > 1 })
            case "more": sheet = .more
            case let name?: tab = Tab(rawValue: name) ?? .bills
            case nil: break
            }
        }
    }

    // MARK: The bar at the bottom

    private var bar: some View {
        HStack(alignment: .bottom, spacing: 0) {
            item(.bills); item(.settle)
            Button { editing = Editing() } label: {
                VStack(spacing: 3) {
                    Image(systemName: "camera.fill").font(.system(size: 24, weight: .semibold)).foregroundStyle(Theme.brandInk)
                        .frame(width: 60, height: 60).background(Theme.brand, in: Circle()).overlay(Circle().stroke(Theme.bg, lineWidth: 5))
                        .shadow(color: Theme.brand.opacity(0.35), radius: 10, y: 6)
                    Text(t("Add bill", "เพิ่มบิล", "Ny regning")).font(.caption.weight(.semibold)).foregroundStyle(Theme.brand).lineLimit(1).minimumScaleFactor(0.7)
                }.frame(maxWidth: .infinity)
            }.buttonStyle(.plain).disabled(detail == nil).padding(.top, -26)
            item(.shopping); item(.plan)
        }
        .dynamicTypeSize(...DynamicTypeSize.xxLarge)
        .padding(.horizontal, 8).padding(.bottom, 4)
        .frame(maxWidth: 520).frame(maxWidth: .infinity)
        .background(alignment: .top) { Theme.card.overlay(alignment: .top) { Theme.line.frame(height: 1) }.ignoresSafeArea() }
    }
    private func item(_ x: Tab) -> some View {
        Button { tab = x } label: {
            VStack(spacing: 4) {
                Image(systemName: x.icon).font(.system(size: 20, weight: tab == x ? .bold : .medium)).frame(height: 24)
                Text(x.word).font(.caption.weight(tab == x ? .semibold : .regular)).lineLimit(1).minimumScaleFactor(0.7)
            }
            .foregroundStyle(tab == x ? Theme.brand : Theme.ink3).padding(.top, 9).frame(maxWidth: .infinity, minHeight: 48).contentShape(Rectangle())
        }.buttonStyle(.plain).accessibilityAddTraits(tab == x ? .isSelected : [])
    }

    // MARK: Sheets

    private func saved() { Task { await load(); await model.reload() } }
    /// Closes the open sheet first; two at a time are not possible.
    private func then(_ next: @escaping () -> Void) { after = next; sheet = nil }

    @ViewBuilder private func open(_ s: Sheet, link: URL?) -> some View {
        if let d = detail, let book = model.book(ref.place) {
            switch s {
            case .bill(let b): BillSheet(book: book, detail: d, me: me, bill: b, edit: { then { editing = Editing(bill: b) } }, delete: { then { act { try await $0.deleteBill(b.id, trip: ref.id) } } })
            case .pick(let b): if let server = model.server { PickItems(server: server, trip: ref.id, bill: b, me: me, currency: d.trip.currency, saved: saved) }
            case .more: more(d, link: link)
            case .edit: GroupEditor(detail: d, place: ref.place) { _ in saved() }
            case .people: PeopleView(ref: ref, detail: d, me: me, saved: saved)
            case .share: ShareView(trip: ref.id) { after = { sheet = .more }; ref = $0; Task { await load() } }
            case .notifications: NotificationsView()
            case .link:
                ConfirmSheet(title: t("Change the link?", "เปลี่ยนลิงก์?", "Endre lenken?"), text: t("The old link stops working for everyone. Send the new one to those who should stay.", "ลิงก์เดิมจะใช้ไม่ได้กับทุกคน ส่งลิงก์ใหม่ให้คนที่ยังอยู่ในกลุ่ม", "Den gamle lenken slutter å virke for alle. Send den nye til dem som skal bli."),
                             button: t("Change the link", "เปลี่ยนลิงก์", "Endre lenken")) {
                    Task {
                        do {
                            guard let shared = model.shared else { return }
                            ref = GroupRef(place: .shared, id: try await shared.changeLink(ref.id))
                            await load(); await model.reload()
                            problem = t("The link has been changed. Send it to your friends.", "เปลี่ยนลิงก์แล้ว ส่งให้เพื่อนได้เลย", "Lenken er endret. Send den til vennene dine.")
                        } catch { problem = words(error) }
                    }
                }
            case .leave:
                ConfirmSheet(title: t("Leave the group?", "ออกจากกลุ่ม?", "Forlate gruppen?"), text: t("The group stays for the others. You can come back with the link.", "กลุ่มยังอยู่สำหรับคนอื่น กลับเข้ามาได้ด้วยลิงก์เดิม", "Gruppen blir værende for de andre. Du kan komme tilbake med lenken."),
                             button: t("Leave", "ออก", "Forlat")) { let id = ref.id; act({ _ in try await model.shared?.leave(id) }) { dismiss(); await model.reload() } }
            case .delete:
                ConfirmSheet(title: t("Delete the group?", "ลบกลุ่มนี้?", "Slette gruppen?"),
                             text: t("“\(d.trip.name)” and its \(d.bills.count) bills are deleted for good.", "“\(d.trip.name)” และบิลทั้ง \(d.bills.count) ใบจะถูกลบถาวร", "«\(d.trip.name)» og de \(d.bills.count) regningene slettes for godt.") + (ref.place == .phone ? "" : " " + t("They are gone for everyone in the group.", "ทุกคนในกลุ่มจะไม่เห็นอีก", "De blir borte for alle i gruppen.")),
                             button: t("Delete group", "ลบกลุ่ม", "Slett gruppen")) { let id = ref.id; act({ try await $0.deleteTrip(id) }) { dismiss(); await model.reload() } }
            case .shopping(let i): ShoppingEditor(item: i, save: { item in act { try await $0.save(item, trip: ref.id) } }, delete: { act { try await $0.deleteShopping(i.id, trip: ref.id) } })
            case .plan(let p): PlanEditor(plan: p, save: { plan in act { try await $0.save(plan, trip: ref.id) } }, delete: { act { try await $0.deletePlan(p.id, trip: ref.id) } })
            }
        }
    }

    private func more(_ d: TripDetail, link: URL?) -> some View {
        SheetPage(title: d.trip.name) {
            if ref.place == .phone, model.shared != nil {
                Button { then { sheet = .share } } label: { Line(title: t("Share with friends", "แชร์กับเพื่อน", "Del med venner"), sub: t("Then you all see the same bills", "แล้วทุกคนเห็นบิลเดียวกัน", "Da ser alle de samme regningene")) { Tile(icon: "person.badge.plus", color: Theme.brand) } end: { Chevron() } }.buttonStyle(RowButtonStyle()).card()
            }
            if ref.place == .shared, let link {
                VStack(spacing: 0) {
                    ShareLink(item: link) { Line(title: t("Invite friends", "ชวนเพื่อน", "Inviter venner"), sub: t("Send a link", "ส่งลิงก์ให้เพื่อน", "Send en lenke")) { Tile(icon: "square.and.arrow.up", color: Theme.brand) } end: { Chevron() } }
                    Theme.line2.frame(height: 1)
                    Button { UIPasteboard.general.url = link; sheet = nil; problem = t("Link copied", "คัดลอกลิงก์แล้ว", "Lenken er kopiert") } label: { Line(title: t("Copy the link", "คัดลอกลิงก์", "Kopier lenken")) { Tile(icon: "link") } end: {} }
                    Theme.line2.frame(height: 1)
                    Button { then { sheet = .link } } label: { Line(title: t("Change the link", "เปลี่ยนลิงก์", "Endre lenken"), sub: t("If the link has reached the wrong person", "ถ้าลิงก์หลุดไปถึงคนที่ไม่ควรได้", "Hvis lenken har havnet hos feil person")) { Tile(icon: "arrow.triangle.2.circlepath") } end: { Chevron() } }
                }.buttonStyle(RowButtonStyle()).card()
            }
            VStack(spacing: 0) {
                Button { then { sheet = .people } } label: { Line(title: t("People", "คนในกลุ่ม", "Personer"), sub: d.members.map(\.shown).joined(separator: ", ")) { Tile(icon: "person.2.fill") } end: { Chevron() } }
                if ref.place == .server, let code = d.trip.inviteCode, let server = model.server {
                    Theme.line2.frame(height: 1)
                    ShareLink(item: server.invitation(code)) { Line(title: t("Invite friends", "ชวนเพื่อน", "Inviter venner"), sub: t("Send a link", "ส่งลิงก์ให้เพื่อน", "Send en lenke")) { Tile(icon: "link") } end: { Chevron() } }
                }
                if ref.place == .shared {
                    Theme.line2.frame(height: 1)
                    Button { then { sheet = .notifications } } label: { Line(title: t("Notifications", "การแจ้งเตือน", "Varsler")) { Tile(icon: "bell.fill") } end: { Chevron() } }
                }
                Theme.line2.frame(height: 1)
                Button { then { sheet = .edit } } label: { Line(title: t("Edit group", "แก้ไขกลุ่ม", "Rediger gruppe"), sub: t("Name, type and currency", "ชื่อ ประเภท และสกุลเงิน", "Navn, type og valuta")) { Tile(icon: "pencil") } end: { Chevron() } }
            }.buttonStyle(RowButtonStyle()).card()
            if ref.place == .shared { Button { then { sheet = .leave } } label: { Label(t("Leave the group", "ออกจากกลุ่ม", "Forlat gruppen"), systemImage: "rectangle.portrait.and.arrow.right") }.buttonStyle(.ghost).padding(.top, 8) }
            Button { then { sheet = .delete } } label: { Label(t("Delete group", "ลบกลุ่ม", "Slett gruppe"), systemImage: "trash") }.buttonStyle(.danger).padding(.top, 8)
        }.presentationDetents([.medium, .large])
    }

    // MARK: Bills

    @ViewBuilder private func bills(_ d: TripDetail) -> some View {
        StatusCard(net: d.net[me] ?? 0, currency: d.trip.currency, label: t("Your balance in this group", "ยอดของคุณในกลุ่มนี้", "Din saldo i gruppen"),
                   action: (t("See who pays whom", "ดูว่าใครต้องโอน", "Se hvem som betaler hvem"), { tab = .settle }))
        Heading(text: t("Bills", "บิล", "Regninger"), more: d.bills.isEmpty ? nil : t("\(money(d, d.bills)) in all", "รวม \(money(d, d.bills))", "\(money(d, d.bills)) totalt"))
        if d.bills.isEmpty { Empty(icon: "doc.text", text: t("No bills yet. Tap the camera to add the first one.", "ยังไม่มีบิล แตะปุ่มกล้องเพื่อเพิ่มบิลแรก", "Ingen regninger ennå. Trykk på kameraet for å legge til den første.")) }
        let days = Dictionary(grouping: d.bills) { String($0.billAt.prefix(10)) }.sorted { $0.key > $1.key }
        ForEach(days, id: \.key) { day, bills in
            HStack { Text(longDay(day)); Spacer(); Text(money(d, bills)).monospacedDigit() }.font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink3).padding(.horizontal, 4).padding(.top, 4)
            Rows(items: bills) { b in
                Button { sheet = b.isClaiming ? .pick(b) : .bill(b) } label: {
                    Line(title: b.title.isEmpty ? b.kind.word : b.title, sub: b.isClaiming ? t("Tap what you had", "แตะรายการของคุณ", "Trykk på det du hadde") : paid(b, d)) {
                        Tile(icon: b.isClaiming ? "hand.tap.fill" : b.kind.icon, color: b.kind.color)
                    } end: { Amount(text: Money.text(b.total, d.trip.currency)) }
                }.buttonStyle(RowButtonStyle())
            }
        }
    }
    private func money(_ d: TripDetail, _ bills: [Bill]) -> String { Money.text(bills.reduce(0) { $0 + $1.total }, d.trip.currency) }
    private func paid(_ b: Bill, _ d: TripDetail) -> String {
        let who = payers(b, d, me)
        guard let mine = b.shares[me], mine != 0 else { return t("\(who) paid · you are not in it", "\(who) จ่าย · คุณไม่ได้หาร", "\(who) betalte · du er ikke med") }
        let v = Money.text(mine, d.trip.currency)
        return t("\(who) paid · your share \(v)", "\(who) จ่าย · ส่วนของคุณ \(v)", "\(who) betalte · din del \(v)")
    }

    // MARK: Who pays whom

    @ViewBuilder private func settle(_ d: TripDetail) -> some View {
        Question(text: t("Who pays whom", "ใครต้องโอนให้ใคร", "Hvem betaler hvem"), sub: t("Few transfers, and everything is settled", "โอนไม่กี่ครั้งก็เคลียร์ครบ", "Få overføringer, og alt er gjort opp"))
        if d.transfers.isEmpty { StatusCard(net: 0, currency: d.trip.currency, label: t("Your balance in this group", "ยอดของคุณในกลุ่มนี้", "Din saldo i gruppen")) }
        ForEach(d.transfers) { x in
            VStack(alignment: .leading, spacing: 14) {
                HStack(spacing: 10) {
                    Avatar(member: d.member(x.from)); Image(systemName: "chevron.right").font(.footnote.weight(.bold)).foregroundStyle(Theme.ink3); Avatar(member: d.member(x.to))
                    Text(pays(x.from, x.to, d)).font(.body.weight(.semibold)).padding(.leading, 2)
                }.accessibilityElement(children: .combine)
                Amount(text: Money.text(x.amount, d.trip.currency), color: x.to == me ? Theme.get : x.from == me ? Theme.owe : Theme.ink, size: 30)
                HStack(spacing: 8) {
                    Button { UIPasteboard.general.string = Money.plain(x.amount); problem = t("Amount copied", "คัดลอกยอดแล้ว", "Beløpet er kopiert") } label: { Label(t("Copy", "คัดลอกยอด", "Kopier"), systemImage: "doc.on.doc") }.buttonStyle(.soft)
                    Button { act { try await $0.pay(x, trip: ref.id) } } label: { Label(t("Paid", "โอนแล้ว", "Betalt"), systemImage: "checkmark") }.buttonStyle(.main)
                }
                if ref.place == .shared, x.to == me {
                    Button { remind(x, d) } label: { Label(t("Remind", "เตือน", "Minn på"), systemImage: "bell") }.buttonStyle(LinkButtonStyle())
                }
                if x.from == me, let phone = d.member(x.to)?.phone, !phone.isEmpty {
                    Button { UIPasteboard.general.string = phone; problem = t("Number copied", "คัดลอกเบอร์แล้ว", "Nummeret er kopiert") } label: { Label(phone, systemImage: "phone") }.buttonStyle(LinkButtonStyle())
                }
            }.card(18)
        }
        Heading(text: t("Everyone's balance", "ยอดของแต่ละคน", "Saldo for alle"))
        Rows(items: d.members) { m in
            let net = d.net[m.id] ?? 0, used = Money.text(d.spent[m.id] ?? 0, d.trip.currency)
            Line(title: m.id == me ? t("You", "คุณ", "Du") : m.shown, sub: t("Spent \(used)", "ใช้ไป \(used)", "Brukte \(used)")) { Avatar(member: m) } end: { Amount(text: net == 0 ? "0" : signed(net, d.trip.currency), color: Theme.net(net)) }
        }
        if !d.payments.isEmpty {
            Heading(text: t("Paid so far", "โอนไปแล้ว", "Betalt så langt"))
            Rows(items: d.payments) { p in
                Line(title: pays(p.fromUser, p.toUser, d), sub: p.createdAt.map { longDay(String($0.prefix(10))) }) { Avatar(member: d.member(p.fromUser), size: 34) } end: {
                    VStack(alignment: .trailing, spacing: 0) {
                        Amount(text: Money.text(p.amount, d.trip.currency))
                        Button(t("Undo", "ยกเลิก", "Angre")) { act { try await $0.deletePayment(p.id, trip: ref.id) } }.buttonStyle(LinkButtonStyle())
                    }
                }
            }
        }
    }
    private func remind(_ x: Transfer, _ d: TripDetail) {
        Task {
            do {
                let sent = try await model.shared?.remind(x, trip: ref.id) ?? 0
                problem = sent > 0 ? t("Reminder sent", "ส่งเตือนแล้ว", "Påminnelse sendt") : t("\(d.name(x.from)) has not turned on notifications", "\(d.name(x.from)) ยังไม่ได้เปิดการแจ้งเตือน", "\(d.name(x.from)) har ikke slått på varsler")
            } catch { problem = words(error) }
        }
    }
    private func pays(_ from: Int, _ to: Int, _ d: TripDetail) -> String {
        if from == me { return t("You pay \(d.name(to))", "คุณโอนให้ \(d.name(to))", "Du betaler \(d.name(to))") }
        if to == me { return t("\(d.name(from)) pays you", "\(d.name(from)) โอนให้คุณ", "\(d.name(from)) betaler deg") }
        return t("\(d.name(from)) pays \(d.name(to))", "\(d.name(from)) โอนให้ \(d.name(to))", "\(d.name(from)) betaler \(d.name(to))")
    }

    // MARK: Shopping

    @ViewBuilder private func shopping(_ d: TripDetail) -> some View {
        Question(text: t("What to buy", "ต้องซื้ออะไรบ้าง", "Hva skal kjøpes"))
        if d.shopping.isEmpty { Empty(icon: "cart", text: t("Nothing to buy", "ยังไม่มีของที่ต้องซื้อ", "Ingenting å kjøpe")) } else {
            Rows(items: d.shopping) { i in
                let done = i.done == 1
                HStack(spacing: 0) {
                    Button { act { try await $0.tick(i.id, done: !done, trip: ref.id) } } label: { Tick(on: done).frame(width: 56, height: 56).contentShape(Rectangle()) }
                        .buttonStyle(.plain).accessibilityLabel(t("Bought", "ซื้อแล้ว", "Kjøpt") + ": " + i.name).accessibilityAddTraits(done ? .isSelected : [])
                    Button { sheet = .shopping(i) } label: {
                        Line(title: i.name, sub: [i.qty, i.store].compactMap { $0 }.filter { !$0.isEmpty }.joined(separator: " · "), strike: done) {} end: {
                            if let p = i.price, p > 0 { Amount(text: Money.text(p, d.trip.currency)) }
                        }.padding(.leading, -14).opacity(done ? 0.55 : 1)
                    }.buttonStyle(RowButtonStyle())
                }
            }
        }
        Button { sheet = .shopping(ShoppingItem()) } label: { Label(t("Add something to buy", "เพิ่มของที่ต้องซื้อ", "Legg til noe å kjøpe"), systemImage: "plus") }.buttonStyle(.ghost).padding(.top, 4)
    }

    // MARK: Plan

    @ViewBuilder private func plans(_ d: TripDetail) -> some View {
        Question(text: t("The plan", "แผนของเรา", "Planen"))
        if d.plans.isEmpty { Empty(icon: "calendar", text: t("No plans yet", "ยังไม่มีแผน", "Ingen planer ennå")) }
        let days = Dictionary(grouping: d.plans, by: \.day).sorted { $0.key < $1.key }
        ForEach(days, id: \.key) { day, plans in
            Text(longDay(day)).font(.display(17)).padding(.top, 8).accessibilityAddTraits(.isHeader)
            VStack(spacing: 8) {
                ForEach(plans) { p in
                    HStack(spacing: 10) {
                        Text(p.time ?? "").font(.footnote).monospacedDigit().foregroundStyle(Theme.ink3).frame(width: 42, alignment: .trailing)
                        Circle().strokeBorder(Theme.brand, lineWidth: 2.5).background(Theme.card, in: Circle()).frame(width: 12, height: 12)
                        Button { sheet = .plan(p) } label: {
                            HStack {
                                VStack(alignment: .leading, spacing: 2) {
                                    Text(p.title).font(.body.weight(.semibold))
                                    if let n = p.note, !n.isEmpty { Text(n).font(.subheadline).foregroundStyle(Theme.ink2) }
                                }.multilineTextAlignment(.leading)
                                Spacer(minLength: 4)
                                if let c = p.estCost, c > 0 { Text(Money.text(c, d.trip.currency)).font(.subheadline).monospacedDigit().foregroundStyle(Theme.ink2) }
                            }.foregroundStyle(Theme.ink).padding(.vertical, 2).card(14, radius: 14)
                        }.buttonStyle(.plain)
                    }
                }
            }.background(alignment: .leading) { Theme.line.frame(width: 2).padding(.leading, 57).padding(.vertical, 12) }
        }
        Button { sheet = .plan(Plan(day: String(BillDraft.stamp.string(from: Date()).prefix(10)))) } label: { Label(t("Add to the plan", "เพิ่มแผน", "Legg til i planen"), systemImage: "plus") }.buttonStyle(.ghost).padding(.top, 4)
    }

    private func load() async {
        guard let book = model.book(ref.place) else { return }
        do {
            me = try await book.me(ref.id); detail = try await book.detail(ref.id)
            guard ref.place == .shared, let shared = model.shared else { return }
            link = try await shared.link(ref.id)
            if try await shared.refresh(ref.id) { detail = try await book.detail(ref.id) }
        }
        catch is CancellationError {}
        catch { problem = words(error) }
    }
    /// Friends change things too. Only while the group is on the screen, and quiet when there is no connection.
    private func watch() async {
        while phase == .active, ref.place == .shared, let shared = model.shared {
            if (try? await shared.refresh(ref.id)) == true { detail = try? await shared.detail(ref.id) }
            do { try await Task.sleep(for: .seconds(20)) } catch { return }
        }
    }
    private func act(_ what: @escaping (any Book) async throws -> Void) { act(what) { await load(); await model.reload() } }
    private func act(_ what: @escaping (any Book) async throws -> Void, then: @escaping () async -> Void) {
        guard let book = model.book(ref.place) else { return }
        Task { do { try await what(book); await then() } catch { problem = words(error) } }
    }
}

/// "Kim", "You" or "Kim + Ada".
func payers(_ b: Bill, _ d: TripDetail, _ me: Int) -> String {
    let ids = b.payers.count > 1 ? b.payers.keys.sorted() : [b.paidBy]
    return ids.map { $0 == me ? t("You", "คุณ", "Du") : d.name($0) }.joined(separator: " + ")
}
/// "Thursday 31 December", in the language of the app.
func longDay(_ day: String) -> String {
    guard let date = BillDraft.stamp.date(from: "\(day)T12:00") else { return day }
    let f = DateFormatter()
    f.locale = Words.locale
    f.setLocalizedDateFormatFromTemplate(Calendar.current.isDate(date, equalTo: Date(), toGranularity: .year) ? "EEEEdMMMM" : "EEEdMMMyyyy")
    return f.string(from: date)
}

struct Tick: View {
    let on: Bool
    var body: some View {
        Circle().strokeBorder(on ? Theme.brand : Theme.ink3, lineWidth: 2).background(on ? Theme.brand : .clear, in: Circle()).frame(width: 26, height: 26)
            .overlay { if on { Image(systemName: "checkmark").font(.system(size: 12, weight: .heavy)).foregroundStyle(Theme.brandInk) } }
    }
}

/// A photo that belongs to a bill.
struct BillPhoto: View {
    let book: any Book
    let trip: Int
    let id: Int
    @State private var image: UIImage?
    var body: some View {
        Group { if let image { Image(uiImage: image).resizable().scaledToFill() } else { Theme.line2 } }
            .task { if let data = try? await book.photo(id, trip: trip) { image = await UIImage(data: data)?.byPreparingThumbnail(ofSize: CGSize(width: 600, height: 800)) } }
    }
}

/// Everything about one bill, like a printed receipt.
struct BillSheet: View {
    let book: any Book
    let detail: TripDetail
    let me: Int
    let bill: Bill
    let edit: () -> Void
    let delete: () -> Void
    @State private var deleting = false
    private var currency: String { detail.trip.currency }
    var body: some View {
        SheetPage(title: bill.title.isEmpty ? bill.kind.word : bill.title) {
            VStack(alignment: .leading, spacing: 0) {
                HStack(alignment: .top) {
                    VStack(alignment: .leading, spacing: 4) {
                        Text(longDay(String(bill.billAt.prefix(10))) + " · " + bill.billAt.suffix(5)).font(.subheadline).foregroundStyle(Theme.ink3)
                        Amount(text: Money.text(bill.total, currency), size: 34)
                        if let c = bill.origCurrency, let v = bill.origTotal { Text(Money.text(v, c)).font(.subheadline).foregroundStyle(Theme.ink3) }
                        Text(t("\(payers(bill, detail, me)) paid", "\(payers(bill, detail, me)) จ่าย", "\(payers(bill, detail, me)) betalte")).foregroundStyle(Theme.ink2)
                    }
                    Spacer()
                    Tile(icon: bill.kind.icon, color: bill.kind.color)
                }.padding(.bottom, 10)
                if bill.items.count > 1 { ForEach(bill.items) { ReceiptLine(name: $0.name, price: Money.text($0.price, currency), minus: $0.price < 0) } }
                if let n = bill.note, !n.isEmpty { Text(n).font(.subheadline).foregroundStyle(Theme.ink2).padding(.top, 10) }
            }.card(18)
            Heading(text: t("Each pays", "แต่ละคนจ่าย", "Hver betaler"))
            Rows(items: detail.members.filter { (bill.shares[$0.id] ?? 0) != 0 }) { m in
                Line(title: m.id == me ? t("You", "คุณ", "Du") : m.shown) { Avatar(member: m, size: 34) } end: { Amount(text: Money.text(bill.shares[m.id] ?? 0, currency)) }
            }
            if !bill.photos.isEmpty {
                ScrollView(.horizontal, showsIndicators: false) {
                    HStack(spacing: 10) { ForEach(bill.photos, id: \.self) { BillPhoto(book: book, trip: detail.trip.id, id: $0).frame(width: 150, height: 200).clipShape(RoundedRectangle(cornerRadius: 14)) } }
                }.padding(.top, 6)
            }
        } bottom: {
            HStack(spacing: 10) {
                Button { deleting = true } label: { Label(t("Delete", "ลบ", "Slett"), systemImage: "trash") }.buttonStyle(.danger)
                Button(action: edit) { Label(t("Edit", "แก้ไข", "Rediger"), systemImage: "pencil") }.buttonStyle(.main)
            }
        }
        .sheet(isPresented: $deleting) { DeleteBill(delete: delete) }
    }
}
private struct DeleteBill: View {
    let delete: () -> Void
    var body: some View {
        ConfirmSheet(title: t("Delete the bill?", "ลบบิลนี้?", "Slette regningen?"), text: t("Everyone's balance changes. The photos are deleted too.", "ยอดของทุกคนจะเปลี่ยน และรูปจะถูกลบด้วย", "Saldoen til alle endres. Bildene slettes også."),
                     button: t("Delete bill", "ลบบิล", "Slett regningen"), action: delete)
    }
}
/// Typewriter text and a dashed line, as on paper.
struct ReceiptLine: View {
    let name: String
    let price: String
    var minus = false
    /// Marked, because it is probably read wrong.
    var unsure = false
    var body: some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            if unsure { Image(systemName: "eye.fill").font(.footnote).foregroundStyle(Theme.warn).accessibilityLabel(t("Check this one", "เช็กรายการนี้", "Sjekk denne")) }
            Text(name).font(.system(.footnote, design: .monospaced).weight(.medium))
            Spacer(minLength: 0)
            Text(price).font(.subheadline.weight(.semibold)).monospacedDigit().foregroundStyle(minus ? Theme.get : Theme.ink)
        }.padding(.vertical, 10).overlay(alignment: .top) { Dashes() }
    }
}
struct Dashes: View {
    var body: some View {
        GeometryReader { g in
            Path { $0.move(to: .zero); $0.addLine(to: CGPoint(x: g.size.width, y: 0)) }.stroke(Theme.line, style: StrokeStyle(lineWidth: 1.5, dash: [4, 4]))
        }.frame(height: 1)
    }
}

struct PeopleView: View {
    @Environment(AppModel.self) private var model
    let ref: GroupRef
    let detail: TripDetail
    let me: Int
    let saved: () -> Void
    @State private var members: [Member] = []
    @State private var name = ""
    @State private var problem: String?
    private var clean: String { name.trimmingCharacters(in: .whitespaces) }
    var body: some View {
        SheetPage(title: t("People", "คนในกลุ่ม", "Personer")) {
            Rows(items: members) { m in
                Line(title: m.name, sub: m.id == me ? t("That's you", "คุณเอง", "Det er deg") : nil) { Avatar(member: m) } end: {
                    if m.id != me {
                        Button { change { try await $0.removeMember(m.id, trip: ref.id) } } label: { Image(systemName: "xmark").font(.footnote.weight(.bold)).foregroundStyle(Theme.ink2).frame(width: 36, height: 36).background(Theme.line2, in: Circle()).frame(width: 44, height: 44) }
                            .buttonStyle(.plain).accessibilityLabel(t("Remove \(m.shown)", "เอา \(m.shown) ออก", "Fjern \(m.shown)"))
                    }
                }
            }
            if ref.place != .server {
                HStack(spacing: 10) {
                    TextField(t("Add person", "เพิ่มคน", "Legg til person"), text: $name).input().onSubmit(add)
                    Button(t("Add", "เพิ่ม", "Legg til"), action: add).buttonStyle(Press(wide: false)).disabled(clean.isEmpty)
                }.padding(.top, 4)
            } else { Note(text: t("Invite people with the link in the group's menu.", "ชวนเพื่อนด้วยลิงก์ในเมนูของกลุ่ม", "Inviter med lenken i gruppens meny."), icon: "link", info: true) }
        }
        .problem($problem)
        .onAppear { members = detail.members }
    }
    private func add() {
        let n = clean
        guard !n.isEmpty else { return }
        name = ""
        change { try await $0.add(member: n, trip: ref.id) }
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
        SheetPage(title: bill.title) {
            Question(text: t("What did you have?", "คุณกินหรือใช้อะไรบ้าง", "Hva hadde du?"), sub: t("Tap your items. Tap again to let go.", "แตะรายการของคุณ แตะซ้ำเพื่อยกเลิก", "Trykk på varene dine. Trykk igjen for å angre."))
            ForEach(bill.items) { i in
                let on = i.shares.contains(me)
                Button { run { try await server.claim(i.id, on: !on) } } label: {
                    HStack(spacing: 12) {
                        Tick(on: on)
                        VStack(alignment: .leading, spacing: 2) {
                            Text(i.name).font(.system(.subheadline, design: .monospaced).weight(.medium)).multilineTextAlignment(.leading)
                            if !i.shares.isEmpty { Text(t("\(i.shares.count) sharing", "หาร \(i.shares.count) คน", "\(i.shares.count) deler")).font(.footnote).foregroundStyle(Theme.ink3) }
                        }
                        Spacer(minLength: 4)
                        Amount(text: Money.text(i.price, currency))
                    }.foregroundStyle(Theme.ink).card(14, radius: 14).overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(on ? Theme.brand : .clear, lineWidth: 2))
                }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
            }
        } bottom: {
            if bill.createdBy == me || bill.paidBy == me {
                Button(t("Everyone has picked", "ทุกคนเลือกครบแล้ว", "Alle har valgt")) { run(close: true) { try await server.finishClaiming(bill.id) } }.buttonStyle(.ghost)
            }
            Button(t("Done", "เสร็จ", "Ferdig")) { dismiss() }.buttonStyle(.main)
        }
        .problem($problem)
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
    @State var item: ShoppingItem
    let save: (ShoppingItem) -> Void
    let delete: () -> Void
    var body: some View {
        SheetPage(title: item.id == 0 ? t("Something to buy", "ของที่ต้องซื้อ", "Noe å kjøpe") : t("Edit", "แก้ไข", "Rediger")) {
            Labeled(label: t("What to buy", "ซื้ออะไร", "Hva skal kjøpes")) { TextField(t("Coffee", "กาแฟ", "Kaffe"), text: $item.name).input() }
            HStack(alignment: .top, spacing: 10) {
                Labeled(label: t("How many", "จำนวน", "Antall")) { TextField("1", text: text(\.qty)).input() }
                Labeled(label: t("Price", "ราคา", "Pris")) { AmountField(title: "0", value: $item.price).input() }
            }
            Labeled(label: t("Shop", "ร้าน", "Butikk")) { TextField("", text: text(\.store)).input() }
        } bottom: { SaveButtons(isNew: item.id == 0, disabled: item.name.trimmingCharacters(in: .whitespaces).isEmpty, save: { save(item) }, delete: delete) }
        .presentationDetents([.medium, .large])
    }
    private func text(_ k: WritableKeyPath<ShoppingItem, String?>) -> Binding<String> { Binding(get: { item[keyPath: k] ?? "" }, set: { item[keyPath: k] = $0 }) }
}

struct PlanEditor: View {
    @State var plan: Plan
    let save: (Plan) -> Void
    let delete: () -> Void
    var body: some View {
        SheetPage(title: plan.id == 0 ? t("New plan", "แผนใหม่", "Ny plan") : t("Edit", "แก้ไข", "Rediger")) {
            Labeled(label: t("What", "ทำอะไร", "Hva")) { TextField(t("Dinner by the harbour", "กินข้าวริมน้ำ", "Middag på brygga"), text: $plan.title).input() }
            Labeled(label: t("When", "เมื่อไหร่", "Når")) {
                DateField(date: Binding(
                    get: { BillDraft.stamp.date(from: "\(plan.day)T\(plan.time.flatMap { $0.isEmpty ? nil : $0 } ?? "12:00")") ?? Date() },
                    set: { let s = BillDraft.stamp.string(from: $0); plan.day = String(s.prefix(10)); plan.time = String(s.suffix(5)) }))
            }
            Labeled(label: t("Expected cost", "งบประมาณ", "Forventet pris")) { AmountField(title: "0", value: $plan.estCost).input() }
            Labeled(label: t("Note", "โน้ต", "Notat")) { TextField("", text: Binding(get: { plan.note ?? "" }, set: { plan.note = $0 }), axis: .vertical).input() }
        } bottom: { SaveButtons(isNew: plan.id == 0, disabled: plan.title.trimmingCharacters(in: .whitespaces).isEmpty, save: { save(plan) }, delete: delete) }
        .presentationDetents([.medium, .large])
    }
}

struct DateField: View {
    @Binding var date: Date
    var body: some View {
        HStack { Image(systemName: "calendar").foregroundStyle(Theme.ink3); Spacer(); DatePicker("", selection: $date).labelsHidden().tint(Theme.brand) }.input()
    }
}

struct SaveButtons: View {
    @Environment(\.dismiss) private var dismiss
    let isNew: Bool
    let disabled: Bool
    let save: () -> Void
    let delete: () -> Void
    var body: some View {
        HStack(spacing: 10) {
            if !isNew { Button { delete(); dismiss() } label: { Label(t("Delete", "ลบ", "Slett"), systemImage: "trash") }.buttonStyle(.danger) }
            Button(t("Save", "บันทึก", "Lagre")) { save(); dismiss() }.buttonStyle(.main).disabled(disabled)
        }
    }
}
