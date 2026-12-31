import Foundation

/// Where something is on a photo. The numbers go from 0 to 1, from the top left corner.
public struct ReceiptSpot: Sendable, Equatable {
    /// Counted from 1.
    public var photo: Int
    public var x: Double, y: Double, width: Double, height: Double
    public init(photo: Int, x: Double, y: Double, width: Double, height: Double) { self.photo = photo; self.x = x; self.y = y; self.width = width; self.height = height }
    func with(_ o: ReceiptSpot) -> ReceiptSpot {
        let l = min(x, o.x), t = min(y, o.y)
        return ReceiptSpot(photo: photo, x: l, y: t, width: max(x + width, o.x + o.width) - l, height: max(y + height, o.y + o.height) - t)
    }
}

/// One line of text on a photo.
struct ReceiptRow: Sendable {
    struct Part: Sendable {
        var text: String
        /// Other ways to read the same ink.
        var others: [String] = []
        /// Too faint to trust.
        var faint = false
    }
    var parts: [Part]
    var spot: ReceiptSpot
    var text: String { parts.map(\.text).joined(separator: "  ") }
}

extension ScannedReceipt {
    /// Finds every item on the photos again, so that a person can compare, and points at the ones that are most likely wrong.
    mutating func locate(_ all: [ReceiptRow]) {
        let rows = photos.flatMap { p in all.filter { $0.spot.photo == p } }
        let amounts = rows.map { ReceiptParser.amounts(in: $0.text) }, words = rows.map { Self.words($0.text) }
        var from = 0, found: [ClosedRange<Int>?] = []
        for item in items {
            let name = Self.words(item.name)
            var best: (rows: ClosedRange<Int>, score: Double)?
            for r in rows.indices.dropFirst(from) where amounts[r].contains(abs(item.price)) {
                // The name can start some lines above the price, but not before the price of the item above.
                var missing = name.subtracting(words[r]), top = r
                for k in stride(from: r - 1, through: max(from, r - 3), by: -1) where !missing.isDisjoint(with: words[k]) && rows[k].spot.photo == rows[r].spot.photo {
                    missing.subtract(words[k]); top = k
                }
                let share = name.isEmpty ? 0 : 1 - Double(missing.count) / Double(name.count)
                if share < 0.4 && r - from > 4 { continue }
                let score = share - 0.02 * Double(r - from)
                if score > best?.score ?? -.infinity { best = (top...r, score) }
            }
            found.append(best?.rows)
            if let best { from = best.rows.upperBound + 1 }
        }
        spots = found.map { f in f.map { rows[$0].map(\.spot).reduce(rows[$0.upperBound].spot) { $0.with($1) } } }
        unsure = []
        for (i, f) in found.enumerated() {
            if let f, rows[f].contains(where: { $0.parts.contains { $0.faint && !Self.words($0.text).isEmpty } }) { unsure.insert(i) }
        }

        guard let total, !items.isEmpty else { return }
        let gap = total - items.reduce(0) { $0 + $1.price }
        guard gap != 0 else { return }
        // The same ink can be read in another way, and exactly one of those makes the receipt add up.
        var fits: Set<[Int]> = []
        for (i, f) in found.enumerated() {
            guard let f else { continue }
            let want = items[i].price + gap
            guard want.signum() == items[i].price.signum() else { continue }
            for part in rows[f.upperBound].parts where ReceiptParser.amounts(in: part.text).contains(abs(items[i].price)) {
                if part.others.contains(where: { ReceiptParser.amounts(in: $0).contains(abs(want)) }) { fits.insert([i, want]) }
            }
        }
        if fits.count == 1, let fit = fits.first { items[fit[0]].price = fit[1]; unsure.insert(fit[0]); return }

        for (i, item) in items.enumerated() {
            if item.price == -gap || Self.lookAlike(item.price, item.price + gap) { unsure.insert(i) }
            if let f = found[i], rows[f.upperBound].parts.contains(where: { $0.faint && ReceiptParser.amounts(in: $0.text).contains(abs(item.price)) }) { unsure.insert(i) }
        }
    }

    private static let word = Rx(#"[\p{L}\p{M}\p{N}]{2,}"#)
    private static let letter = Rx(#"\p{L}"#)
    private static func words(_ s: String) -> Set<String> { Set(word.all(s.lowercased()).filter(letter.hits)) }

    private static let alike: Set<String> = ["38", "35", "56", "58", "68", "08", "06", "09", "89", "17", "14", "27", "49"]
    /// One digit differs, and those two digits look the same on bad paper: 32,90 and 52,90.
    static func lookAlike(_ a: Int, _ b: Int) -> Bool {
        let x = Array(String(abs(a))), y = Array(String(abs(b)))
        guard a.signum() == b.signum(), x.count == y.count else { return false }
        let other = zip(x, y).filter { $0 != $1 }
        return other.count == 1 && alike.contains(String([other[0].0, other[0].1].sorted()))
    }
}
