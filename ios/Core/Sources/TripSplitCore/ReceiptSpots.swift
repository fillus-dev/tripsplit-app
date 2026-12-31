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

    static func rows(_ pieces: [ReceiptLayout.Piece]) -> [ReceiptRow] {
        ReceiptLayout.rows(pieces).compactMap { row in
            let spots = row.compactMap(\.spot)
            guard let one = spots.first else { return nil }
            return ReceiptRow(parts: row.map { .init(text: $0.text, others: $0.others, faint: $0.trust < 0.5) }, spot: spots.reduce(one) { $0.with($1) })
        }
    }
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
            let exact = rows.indices.dropFirst(from).filter { amounts[$0].contains(abs(item.price)) }
            // A corrected price is not on the photo as such: "58,97" for 59,97.
            let may = item.price == 0 ? rows.indices.dropFirst(from).filter { !name.isDisjoint(with: words[$0]) }
                : exact.isEmpty ? rows.indices.dropFirst(from).filter { amounts[$0].contains { Self.lookAlike($0, abs(item.price)) } } : exact
            for r in may {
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
            // The price can have landed on the line above the name.
            if item.price != 0 {
                for r in rows.indices.dropFirst(from + 1) where amounts[r - 1].contains(abs(item.price)) && !Self.anyPrice.hits(rows[r].text) && rows[r].spot.photo == rows[r - 1].spot.photo {
                    let share = name.isEmpty ? 0 : Double(name.intersection(words[r]).count) / Double(name.count), score = share - 0.02 * Double(r - from)
                    if share > 0.6, score > best?.score ?? -.infinity { best = (r - 1...r, score) }
                }
            }
            found.append(best?.rows)
            if let best { from = best.rows.upperBound + 1 }
        }
        spots = found.map { f in f.map { rows[$0].map(\.spot).reduce(rows[$0.upperBound].spot) { $0.with($1) } } }
        unsure = []
        for (i, f) in found.enumerated() {
            if let f, rows[f].contains(where: { $0.parts.contains { $0.faint && !Self.words($0.text).isEmpty } }) { unsure.insert(i) }
        }

        likeTheOthers(found, rows)

        let sum = items.reduce(0) { $0 + $1.price }
        guard !items.isEmpty else { return }
        if total == sum { return dropBlanks() }
        // The amount paid is printed several times: the total, the payment, the VAT table. What is there twice, or what the VAT table adds up to, is sure.
        let tail = Array(rows[from...]), vat = tail.compactMap { ReceiptParser.vatRow($0.text) }, whole = vat.reduce(0, +)
        func sure(_ t: Int) -> Bool { t > 0 && (whole == t || (whole == 2 * t && vat.contains(t)) || tail.count { ReceiptParser.amounts(in: $0.text).contains(t) } > 1) }
        let seen = tail.reduce(into: Set(vat + [whole])) { $0.formUnion(ReceiptParser.amounts(in: $1.text)) }.filter { $0 != total && sure($0) }
        if seen.contains(sum) { total = sum; return dropBlanks() }
        let blank = items.indices.filter { items[$0].price == 0 }
        if let total, total < sum { found = zip(items, found).filter { $0.0.price != 0 }.map(\.1); dropBlanks() } else if !blank.isEmpty {
            // The price of the only name without one is what is missing, when nearly everything else was read.
            if blank.count == 1, items.count > 3, let total, total - sum < sum, sure(total) { items[blank[0]].price = total - sum }
            unsure.formUnion(blank)
            return
        }

        // When the total itself is printed once only, it can also be an amount that is printed once: "396,50" was only one line of the VAT table.
        func near(_ l: Set<Int>) -> [Int] { l.sorted { (abs($0 - sum), $0) < (abs($1 - sum), $1) } }
        var once: Set<Int> = []
        if let total, whole != 2 * total, tail.count(where: { ReceiptParser.amounts(in: $0.text).contains(total) }) < 2 { once = tail.reduce(into: Set<Int>()) { $0.formUnion(ReceiptParser.amounts(in: $1.text)) }.filter { $0 > total && !seen.contains($0) } }
        for t in [total].compactMap({ $0 }) + near(Set(seen)) + near(once) {
            let gap = t - sum
            // The same ink can be read in another way, or one digit was taken for another that looks like it. Believed when exactly one change makes the receipt add up.
            var fits: Set<[Int]> = [], alike: Set<[Int]> = []
            for (i, item) in items.enumerated() {
                let want = item.price + gap
                if sure(t) || once.contains(t), Self.lookAlike(item.price, want) { alike.insert([i, want]) }
                guard let f = found[i], want.signum() == item.price.signum() else { continue }
                for part in rows[f.upperBound].parts where ReceiptParser.amounts(in: part.text).contains(abs(item.price)) {
                    if part.others.contains(where: { ReceiptParser.amounts(in: $0).contains(abs(want)) }) { fits.insert([i, want]) }
                }
            }
            if fits.isEmpty { fits = alike }
            if fits.count == 1, let fit = fits.first { items[fit[0]].price = fit[1]; unsure.insert(fit[0]); total = t; return }
        }

        guard let total else { return }
        let gap = total - sum
        for (i, item) in items.enumerated() {
            if item.price == -gap || Self.lookAlike(item.price, item.price + gap) { unsure.insert(i) }
            if let f = found[i], rows[f.upperBound].parts.contains(where: { $0.faint && ReceiptParser.amounts(in: $0.text).contains(abs(item.price)) }) { unsure.insert(i) }
        }
    }

    /// Nothing is missing, so names without a price are no items.
    private mutating func dropBlanks() {
        let keep = items.indices.filter { items[$0].price != 0 }
        guard keep.count < items.count else { return }
        unsure = Set(keep.enumerated().filter { unsure.contains($0.element) }.map(\.offset))
        spots = keep.map { spots[$0] }; items = keep.map { items[$0] }
    }
    private static let anyPrice = Rx(#"\d[.,]\d{2}(?!\d)"#)

    /// "EEVITAL SHAMPOO" above "ELVITAL BALSAM": the same brand, read in two ways. Corrected when the same ink can also be read like the other line, otherwise marked.
    private mutating func likeTheOthers(_ found: [ClosedRange<Int>?], _ rows: [ReceiptRow]) {
        func twins(_ i: Int) -> [(word: String, twin: String)] {
            let others = items.indices.filter { $0 != i }.flatMap { Self.whole.all(items[$0].name) }
            return Self.whole.all(items[i].name).compactMap { w in others.first { Self.oneLetter(w, $0) }.map { (w, $0) } }
        }
        for (i, f) in found.enumerated() {
            guard let f else { continue }
            let ways = rows[f].flatMap { $0.parts.flatMap(\.others) }.flatMap(Self.whole.all)
            for t in twins(i) where ways.contains(t.twin) { items[i].name = items[i].name.replacingOccurrences(of: t.word, with: t.twin) }
        }
        for i in items.indices where !twins(i).isEmpty { unsure.insert(i) }
    }
    private static let whole = Rx(#"\p{L}{6,}"#)
    private static func oneLetter(_ a: String, _ b: String) -> Bool { a.count == b.count && zip(a, b).count { $0 != $1 } == 1 }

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
