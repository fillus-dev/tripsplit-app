import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// Groups that stay on this phone. People in them are just names.
public actor LocalBook: Book {
    struct Stored: Codable {
        var trip: Trip
        var members: [Member]
        var bills: [Bill] = []
        var payments: [Payment] = []
        var plans: [Plan] = []
        var shopping: [ShoppingItem] = []
    }
    struct File: Codable { var next = 1; var trips: [Stored] = [] }

    private let folder: URL
    private var file: File
    /// The first person of every group is the owner of the phone, with this id.
    public static let owner = 1

    /// Throws when there is a file that cannot be read, so that it is never overwritten.
    public init(folder: URL) throws {
        self.folder = folder
        try FileManager.default.createDirectory(at: folder.appendingPathComponent("photos"), withIntermediateDirectories: true)
        let url = folder.appendingPathComponent("groups.json")
        file = FileManager.default.fileExists(atPath: url.path) ? try JSONDecoder().decode(File.self, from: Data(contentsOf: url)) : File(next: 2)
    }

    private func change<T>(_ edit: (inout File) throws -> T) throws -> T {
        var copy = file
        let result = try edit(&copy)
        try JSONEncoder().encode(copy).write(to: folder.appendingPathComponent("groups.json"), options: .atomic)
        file = copy
        return result
    }
    private func change<T>(_ trip: Int, _ edit: (inout Stored, () -> Int) throws -> T) throws -> T {
        try change { f in
            guard let i = f.trips.firstIndex(where: { $0.trip.id == trip }) else { throw BookError("trip_not_found") }
            var next = f.next
            let result = try edit(&f.trips[i]) { next += 1; return next - 1 }
            f.next = next
            return result
        }
    }
    private func stored(_ trip: Int) throws -> Stored {
        guard let s = file.trips.first(where: { $0.trip.id == trip }) else { throw BookError("trip_not_found") }
        return s
    }
    private func photoURL(_ id: Int) -> URL { folder.appendingPathComponent("photos/\(id).jpg") }
    private func removePhotos(_ ids: [Int]) { for id in ids { try? FileManager.default.removeItem(at: photoURL(id)) } }

    public func me() -> Int { Self.owner }

    public func trips() throws -> [TripSummary] {
        try file.trips.reversed().map { s in
            let d = try detail(s.trip.id)
            return TripSummary(id: s.trip.id, name: s.trip.name, emoji: s.trip.emoji, currency: s.trip.currency, archived: 0,
                               spent: s.bills.reduce(0) { $0 + $1.total }, myNet: d.net[Self.owner] ?? 0, unclaimed: 0, members: s.members)
        }
    }

    public func detail(_ trip: Int) throws -> TripDetail {
        let s = try stored(trip), ids = s.members.map(\.id)
        let bills = s.bills.map { b -> Bill in
            var b = b
            b.shares = SplitMath.shares(total: b.total, mode: b.splitMode ?? .items, split: b.split, items: b.items, members: ids)
            return b
        }.sorted { ($0.billAt, $0.id) > ($1.billAt, $1.id) }
        let sums = SplitMath.balances(members: ids, bills: bills.map { ($0.payers, $0.shares) }, payments: s.payments)
        return TripDetail(trip: s.trip, members: s.members, bills: bills, payments: s.payments.reversed(),
                          plans: s.plans.sorted { ($0.day, $0.time ?? "99", $0.id) < ($1.day, $1.time ?? "99", $1.id) },
                          shopping: s.shopping.sorted { ($0.done, $0.store ?? "", $0.id) < ($1.done, $1.store ?? "", $1.id) },
                          net: sums.net, spent: sums.spent, transfers: SplitMath.settle(sums.net))
    }

    public func save(_ d: TripDraft, trip: Int?) throws -> Int {
        if let trip {
            try change(trip) { s, _ in
                s.trip.name = d.name; s.trip.emoji = d.emoji; s.trip.kind = d.kind
                if s.bills.isEmpty && s.payments.isEmpty { s.trip.currency = d.currency }
            }
            return trip
        }
        return try change { f in
            let id = f.next
            f.next += 1
            f.trips.append(Stored(trip: Trip(id: id, name: d.name, emoji: d.emoji, currency: d.currency, kind: d.kind, createdBy: Self.owner), members: []))
            return id
        }
    }
    public func deleteTrip(_ trip: Int) throws {
        let photos = try stored(trip).bills.flatMap(\.photos)
        try change { $0.trips.removeAll { $0.trip.id == trip } }
        removePhotos(photos)
    }

    /// The first name in a group is that of the phone's owner.
    public func add(member name: String, trip: Int) throws {
        try change(trip) { s, new in s.members.append(Member(id: s.members.isEmpty ? Self.owner : new(), name: name, nickname: name)) }
    }
    public func rename(member: Int, to name: String, trip: Int) throws {
        try change(trip) { s, _ in
            guard let i = s.members.firstIndex(where: { $0.id == member }) else { return }
            s.members[i].name = name; s.members[i].nickname = name
        }
    }
    public func removeMember(_ member: Int, trip: Int) throws {
        let d = try detail(trip)
        if member == Self.owner { throw BookError("owner_cannot_leave") }
        // Also someone who is only named in a split, because the bill would then be shared by others.
        let used = d.bills.contains { b in
            var named = b.payers[member] != nil || b.shares[member] != nil || b.items.contains { $0.shares.contains(member) }
            switch b.split { case .people(let p)?: named = named || p.contains(member); case .numbers(let n)?: named = named || n[member] != nil; case nil: break }
            return named
        } || d.payments.contains { $0.fromUser == member || $0.toUser == member }
        if used { throw BookError("member_has_bills") }
        try change(trip) { s, _ in s.members.removeAll { $0.id == member } }
    }

    public func save(_ d: BillDraft, in detail: TripDetail) throws {
        let group = detail.trip.currency
        if let problem = d.problem(groupCurrency: group) { throw problem }
        let rate = d.currency == group ? 1 : d.rate!
        func conv(_ v: Int) -> Int { Int((Double(v) * rate).rounded()) }
        let total = conv(d.sum), old = detail.bills.first { $0.id == d.id }
        var split = d.split
        if d.mode == .exact, case .numbers(let n)? = split {
            split = .numbers(SplitMath.scale(n.mapValues { Int($0.rounded()) }, to: total).mapValues(Double.init))
        }
        var written: [Int] = []
        do {
            try change(detail.trip.id) { s, new in
                var items = d.billItems().map { it -> BillItem in
                    var i = it
                    i.id = new(); i.price = conv(it.price); i.fixed = it.fixed?.mapValues(conv)
                    // Rounding must not break "everyone's amount is fixed".
                    if var f = i.fixed, i.shares.allSatisfy({ f[$0] != nil }), let last = f.keys.max() {
                        f[last]! += i.price - f.values.reduce(0, +)
                        i.fixed = f
                    }
                    return i
                }
                if items.isEmpty { items = [BillItem(id: new(), name: d.title, price: total, shares: [])] }
                for p in d.newPhotos {
                    let id = new()
                    try p.write(to: photoURL(id), options: .atomic)
                    written.append(id)
                }
                let several = d.payers.count > 1 ? SplitMath.scale(d.payers, to: total) : nil
                let bill = Bill(id: d.id ?? new(), title: d.title, place: d.place.isEmpty ? nil : d.place, category: d.category.rawValue,
                                paidBy: several?.max { ($0.value, -$0.key) < ($1.value, -$1.key) }?.key ?? d.paidBy, billAt: d.at, total: total,
                                note: d.note.isEmpty ? nil : d.note, createdBy: Self.owner, splitMode: d.mode, split: split, items: items,
                                payers: several ?? [d.paidBy: total], shares: [:], photos: d.keptPhotos + written, comments: 0,
                                origCurrency: rate == 1 && d.currency == group ? nil : d.currency, origTotal: d.currency == group ? nil : d.sum, claimOpen: 0)
                if let i = s.bills.firstIndex(where: { $0.id == bill.id }) { s.bills[i] = bill } else { s.bills.append(bill) }
            }
        } catch { removePhotos(written); throw error }
        removePhotos((old?.photos ?? []).filter { !d.keptPhotos.contains($0) })
    }
    public func deleteBill(_ bill: Int, trip: Int) throws {
        let photos = try stored(trip).bills.first { $0.id == bill }?.photos ?? []
        try change(trip) { s, _ in s.bills.removeAll { $0.id == bill } }
        removePhotos(photos)
    }

    public func pay(_ t: Transfer, trip: Int) throws {
        try change(trip) { s, new in
            s.payments.append(Payment(id: new(), fromUser: t.from, toUser: t.to, amount: t.amount, createdBy: Self.owner, createdAt: BillDraft.stamp.string(from: Date())))
        }
    }
    public func deletePayment(_ payment: Int, trip: Int) throws { try change(trip) { s, _ in s.payments.removeAll { $0.id == payment } } }

    public func save(_ item: ShoppingItem, trip: Int) throws {
        try change(trip) { s, new in
            if let i = s.shopping.firstIndex(where: { $0.id == item.id }) { s.shopping[i] = item; return }
            var it = item
            it.id = new(); it.createdBy = Self.owner
            s.shopping.append(it)
        }
    }
    public func tick(_ item: Int, done: Bool, trip: Int) throws {
        try change(trip) { s, _ in if let i = s.shopping.firstIndex(where: { $0.id == item }) { s.shopping[i].done = done ? 1 : 0 } }
    }
    public func deleteShopping(_ item: Int, trip: Int) throws { try change(trip) { s, _ in s.shopping.removeAll { $0.id == item } } }

    public func save(_ plan: Plan, trip: Int) throws {
        try change(trip) { s, new in
            if let i = s.plans.firstIndex(where: { $0.id == plan.id }) { s.plans[i] = plan; return }
            var p = plan
            p.id = new(); p.createdBy = Self.owner
            s.plans.append(p)
        }
    }
    public func deletePlan(_ plan: Int, trip: Int) throws { try change(trip) { s, _ in s.plans.removeAll { $0.id == plan } } }

    public func photo(_ id: Int) throws -> Data { try Data(contentsOf: photoURL(id)) }

    /// Rates of the European Central Bank. Only the two currencies are sent.
    public func rate(from: String, to: String) async throws -> Double {
        struct Answer: Decodable { var rates: [String: Double] }
        let url = URL(string: "https://api.frankfurter.dev/v1/latest?base=\(from)&symbols=\(to)")!
        guard let (data, _) = try? await URLSession.shared.data(from: url), let rate = (try? JSONDecoder().decode(Answer.self, from: data))?.rates[to] else { throw BookError("rate_unavailable") }
        return rate
    }
}
