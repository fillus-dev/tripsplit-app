import Foundation

/// What people have corrected in readings, so that the same mistake is not made twice. It stays on the phone.
public struct ReadingMemory: Codable, Equatable, Sendable {
    /// For every shop: how a name was read, and what a person made of it.
    private var names: [String: [String: String]] = [:]
    private var shops: [String: String] = [:]
    private static let most = 3000

    public init() {}
    public var count: Int { shops.count + names.values.reduce(0) { $0 + $1.count } }

    /// Remembers what was changed in a bill that is being saved. Prices differ from bill to bill, so only names are worth remembering.
    public mutating func learn(from draft: BillDraft) {
        let shop = Self.key(draft.readStore ?? "")
        for item in draft.items {
            guard let read = item.read else { continue }
            let k = Self.key(read), now = item.name.trimmingCharacters(in: .whitespacesAndNewlines)
            guard k.count > 1, !now.isEmpty else { continue }
            if now == read { names[shop]?[k] = nil }
            else if names[shop]?[k] != nil || count < Self.most { names[shop, default: [:]][k] = now }
        }
        if names[shop]?.isEmpty == true { names[shop] = nil }
        guard let read = draft.readStore, shop.count > 1 else { return }
        let title = draft.title.trimmingCharacters(in: .whitespacesAndNewlines), t = Self.key(title)
        if title == read { shops[shop] = nil }
        // "FJ0RD MAT" is a mistake for "Fjord Mat". "Dinner with Kim" is only what this one bill is called.
        else if !t.isEmpty, Self.distance(shop, t) * 5 <= shop.count * 2, shops[shop] != nil || count < Self.most { shops[shop] = title }
    }

    /// Puts in the names that a person gave to the same words before.
    public func correct(_ draft: inout BillDraft) {
        let shop = Self.key(draft.readStore ?? "")
        if let known = names[shop] {
            for i in draft.items.indices {
                if let r = draft.items[i].read, let better = Self.find(Self.key(r), in: known) { draft.items[i].name = better }
            }
        }
        if let read = draft.readStore, draft.title == read, let better = shops[shop] { draft.title = better; draft.place = better }
    }

    /// The same words, or almost: faint letters are not read the same way every time. Numbers have to be the same, "MILK 1L" is not "MILK 2L".
    static func find(_ k: String, in known: [String: String]) -> String? {
        if let same = known[k] { return same }
        guard k.count >= 8 else { return nil }
        let digits = k.filter(\.isNumber)
        let near = known.filter { abs($0.key.count - k.count) <= k.count / 8 && $0.key.filter(\.isNumber) == digits && distance($0.key, k) <= k.count / 8 }
        return Set(near.values).count == 1 ? near.first?.value : nil
    }
    static func key(_ s: String) -> String { String(String.UnicodeScalarView(s.uppercased().unicodeScalars.filter { CharacterSet.alphanumerics.contains($0) })) }
    /// How many letters have to be changed, added or left out.
    static func distance(_ a: String, _ b: String) -> Int {
        let x = Array(a), y = Array(b)
        var row = Array(0...y.count)
        for i in x.indices {
            var before = row[0]
            row[0] = i + 1
            for j in y.indices {
                let now = row[j + 1]
                row[j + 1] = min(now + 1, row[j] + 1, before + (x[i] == y[j] ? 0 : 1))
                before = now
            }
        }
        return row[y.count]
    }
}
