import Foundation

/// The money math of server/split.js. fixtures/splits.json keeps the two alike.
public enum SplitMath {
    /// As even as possible; what is left over goes to the lowest ids.
    public static func even(_ amount: Int, _ ids: [Int]) -> [Int: Int] {
        guard !ids.isEmpty else { return [:] }
        let base = abs(amount) / ids.count, rest = abs(amount) % ids.count
        var out: [Int: Int] = [:]
        for (i, id) in ids.sorted().enumerated() { out[id] = (amount < 0 ? -1 : 1) * (base + (i < rest ? 1 : 0)) }
        return out
    }

    /// Makes the numbers add up to `target`; the largest fractions are rounded up.
    public static func scale(_ map: [Int: Int], to target: Int) -> [Int: Int] {
        let sum = map.values.reduce(0, +)
        if sum == target || sum == 0 { return map }
        let raw = map.keys.sorted().map { (id: $0, value: Double(map[$0]!) * Double(target) / Double(sum)) }
        var out: [Int: Int] = [:]
        for r in raw { out[r.id] = Int(r.value.rounded(.down)) }
        var left = target - out.values.reduce(0, +)
        let order = raw.enumerated().sorted { a, b in
            let x = a.element.value - a.element.value.rounded(.down), y = b.element.value - b.element.value.rounded(.down)
            return x != y ? x > y : a.offset < b.offset
        }
        var i = 0
        while left > 0 && i < order.count * 2 { out[order[i % order.count].element.id]! += 1; i += 1; left -= 1 }
        return out
    }

    /// People with a fixed amount pay that; the others share the rest.
    public static func item(_ item: BillItem) -> [Int: Int] {
        var out: [Int: Int] = [:]
        for u in item.shares { if let v = item.fixed?[u] { out[u] = v } }
        let rest = item.shares.filter { out[$0] == nil }
        if rest.isEmpty { return out }
        return out.merging(even(item.price - out.values.reduce(0, +), rest)) { a, _ in a }
    }

    /// Who used how much of one bill.
    public static func shares(total: Int, mode: SplitMode, split: Split?, items: [BillItem], claiming: Bool = false, members: [Int]) -> [Int: Int] {
        switch mode {
        case .equal:
            var ids: [Int] = []
            if case .people(let p)? = split { ids = p.filter(members.contains) }
            return even(total, ids.isEmpty ? members : ids)
        case .shares, .percent, .exact:
            var map: [Int: Int] = [:]
            if case .numbers(let n)? = split {
                for (u, v) in n where v > 0 && members.contains(u) { map[u] = Int((mode == .exact ? v : v * 1e6).rounded()) }
            }
            if map.isEmpty { return even(total, members) }
            return mode == .exact ? map : scale(map, to: total)
        case .items:
            var sum: [Int: Int] = [:]
            for var it in items {
                if it.shares.isEmpty && claiming { it.shares = members }
                for (u, v) in self.item(it) { sum[u, default: 0] += v }
            }
            return scale(sum, to: total)
        }
    }

    public static func balances(members: [Int], bills: [(payers: [Int: Int], shares: [Int: Int])], payments: [Payment]) -> (net: [Int: Int], spent: [Int: Int]) {
        var net = Dictionary(uniqueKeysWithValues: members.map { ($0, 0) }), spent = net
        for b in bills {
            for (u, v) in b.payers { net[u, default: 0] += v }
            for (u, v) in b.shares { net[u, default: 0] -= v; spent[u, default: 0] += v }
        }
        for p in payments { net[p.fromUser, default: 0] += p.amount; net[p.toUser, default: 0] -= p.amount }
        return (net, spent)
    }

    /// Few transfers that settle everything.
    public static func settle(_ net: [Int: Int]) -> [Transfer] {
        let ids = net.keys.sorted()
        func side(_ sign: Int) -> [(id: Int, left: Int)] {
            ids.filter { net[$0]! * sign > 0 }.map { ($0, abs(net[$0]!)) }.enumerated()
                .sorted { $0.element.1 != $1.element.1 ? $0.element.1 > $1.element.1 : $0.offset < $1.offset }.map { ($0.element.0, $0.element.1) }
        }
        var owe = side(-1), get = side(1), out: [Transfer] = [], i = 0, j = 0
        while i < owe.count && j < get.count {
            let amount = min(owe[i].left, get[j].left)
            out.append(Transfer(from: owe[i].id, to: get[j].id, amount: amount))
            owe[i].left -= amount; get[j].left -= amount
            if owe[i].left == 0 { i += 1 }
            if get[j].left == 0 { j += 1 }
        }
        return out
    }
}
