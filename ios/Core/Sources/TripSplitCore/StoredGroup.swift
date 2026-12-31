import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A group as it is kept: on this phone, or encrypted for friends. The website of the relay writes the same JSON.
/// Everything a person can do to a group is here. `me` is who does it, and `new` gives the next free number.
public struct StoredGroup: Codable, Equatable, Sendable {
    public internal(set) var trip: Trip
    public internal(set) var members: [Member]
    var bills: [Bill] = []
    var payments: [Payment] = []
    var plans: [Plan] = []
    var shopping: [ShoppingItem] = []
    /// Only in shared groups: the next free number, and who has opened the group on a phone of their own.
    var next: Int?
    public internal(set) var joined: [Int]?

    init(trip: Trip, members: [Member] = []) { self.trip = trip; self.members = members }

    var photos: [Int] { bills.flatMap(\.photos) }

    var detail: TripDetail {
        let ids = members.map(\.id)
        let bills = bills.map { b -> Bill in
            var b = b
            b.shares = SplitMath.shares(total: b.total, mode: b.splitMode ?? .items, split: b.split, items: b.items, members: ids)
            return b
        }.sorted { ($0.billAt, $0.id) > ($1.billAt, $1.id) }
        let sums = SplitMath.balances(members: ids, bills: bills.map { ($0.payers, $0.shares) }, payments: payments)
        return TripDetail(trip: trip, members: members, bills: bills, payments: payments.reversed(),
                          plans: plans.sorted { ($0.day, $0.time ?? "99", $0.id) < ($1.day, $1.time ?? "99", $1.id) },
                          shopping: shopping.sorted { ($0.done, $0.store ?? "", $0.id) < ($1.done, $1.store ?? "", $1.id) },
                          net: sums.net, spent: sums.spent, transfers: SplitMath.settle(sums.net))
    }
    func summary(me: Int) -> TripSummary {
        TripSummary(id: trip.id, name: trip.name, emoji: trip.emoji, currency: trip.currency, archived: 0,
                    spent: bills.reduce(0) { $0 + $1.total }, myNet: detail.net[me] ?? 0, unclaimed: 0, members: members)
    }

    mutating func edit(_ d: TripDraft) {
        trip.name = d.name; trip.emoji = d.emoji; trip.kind = d.kind
        if bills.isEmpty && payments.isEmpty { trip.currency = d.currency }
    }
    mutating func remove(member: Int, me: Int) throws {
        if member == me { throw BookError("owner_cannot_leave") }
        if joined?.contains(member) == true { throw BookError("member_uses_group") }
        let d = detail
        // Also someone who is only named in a split, because the bill would then be shared by others.
        let used = d.bills.contains { b in
            var named = b.payers[member] != nil || b.shares[member] != nil || b.items.contains { $0.shares.contains(member) }
            switch b.split { case .people(let p)?: named = named || p.contains(member); case .numbers(let n)?: named = named || n[member] != nil; case nil: break }
            return named
        } || d.payments.contains { $0.fromUser == member || $0.toUser == member }
        if used { throw BookError("member_has_bills") }
        members.removeAll { $0.id == member }
    }

    /// `added` are the numbers of the new photos, which are already saved. Gives the bill, and the photos that no longer belong to it.
    mutating func save(_ d: BillDraft, added: [Int], me: Int, new: () -> Int) throws -> (bill: Bill, gone: [Int]) {
        let group = trip.currency
        if let problem = d.problem(groupCurrency: group) { throw problem }
        let rate = d.currency == group ? 1 : d.rate!
        func conv(_ v: Int) -> Int { Int((Double(v) * rate).rounded()) }
        let total = conv(d.sum), at = bills.firstIndex { $0.id == d.id }, old = at.map { bills[$0] }
        var split = d.split
        if d.mode == .exact, case .numbers(let n)? = split {
            split = .numbers(SplitMath.scale(n.mapValues { Int($0.rounded()) }, to: total).mapValues(Double.init))
        }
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
        let several = d.payers.count > 1 ? SplitMath.scale(d.payers, to: total) : nil
        let bill = Bill(id: d.id ?? new(), title: d.title, place: d.place.isEmpty ? nil : d.place, category: d.category.rawValue,
                        paidBy: several?.max { ($0.value, -$0.key) < ($1.value, -$1.key) }?.key ?? d.paidBy, billAt: d.at, total: total,
                        note: d.note.isEmpty ? nil : d.note, createdBy: old?.createdBy ?? me, splitMode: d.mode, split: split, items: items,
                        payers: several ?? [d.paidBy: total], shares: [:], photos: d.keptPhotos + added, comments: 0,
                        origCurrency: rate == 1 && d.currency == group ? nil : d.currency, origTotal: d.currency == group ? nil : d.sum, claimOpen: 0)
        if let at { bills[at] = bill } else { bills.append(bill) }
        return (bill, (old?.photos ?? []).filter { !d.keptPhotos.contains($0) })
    }
    /// Gives the photos that belonged to it.
    mutating func remove(bill: Int) -> [Int] {
        defer { bills.removeAll { $0.id == bill } }
        return bills.first { $0.id == bill }?.photos ?? []
    }
    mutating func pay(_ t: Transfer, me: Int, new: () -> Int) {
        payments.append(Payment(id: new(), fromUser: t.from, toUser: t.to, amount: t.amount, createdBy: me, createdAt: BillDraft.stamp.string(from: Date())))
    }
    mutating func save(_ item: ShoppingItem, me: Int, new: () -> Int) {
        if let i = shopping.firstIndex(where: { $0.id == item.id }) { shopping[i] = item; return }
        var it = item
        it.id = new(); it.createdBy = me
        shopping.append(it)
    }
    mutating func tick(_ item: Int, done: Bool) {
        if let i = shopping.firstIndex(where: { $0.id == item }) { shopping[i].done = done ? 1 : 0 }
    }
    mutating func save(_ plan: Plan, me: Int, new: () -> Int) {
        if let i = plans.firstIndex(where: { $0.id == plan.id }) { plans[i] = plan; return }
        var p = plan
        p.id = new(); p.createdBy = me
        plans.append(p)
    }
}

/// Rates of the European Central Bank. Only the two currencies are sent.
enum Rates {
    static func rate(from: String, to: String) async throws -> Double {
        struct Answer: Decodable { var rates: [String: Double] }
        let url = URL(string: "https://api.frankfurter.dev/v1/latest?base=\(from)&symbols=\(to)")!
        guard let (data, _) = try? await URLSession.shared.data(from: url), let rate = (try? JSONDecoder().decode(Answer.self, from: data))?.rates[to] else { throw BookError("rate_unavailable") }
        return rate
    }
}
