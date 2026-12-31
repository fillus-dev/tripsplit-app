import Foundation

/// Puts the pieces of text found in a photo back into the lines of the receipt: "MILK" on the left and "21,90" on the right are one line.
public enum ReceiptLayout {
    /// The middle of a piece and its size, in pixels, y growing downwards. `angle` is that of its baseline, in radians.
    public struct Piece: Sendable {
        public var text: String, x: Double, y: Double, width: Double, height: Double, angle: Double
        /// For the way back to the photo.
        var spot: ReceiptSpot?, others: [String] = [], trust = 1.0
        public init(text: String, x: Double, y: Double, width: Double, height: Double, angle: Double = 0) {
            self.text = text; self.x = x; self.y = y; self.width = width; self.height = height; self.angle = angle
        }
    }

    public static func lines(_ pieces: [Piece]) -> String {
        rows(pieces).map { $0.map(\.text).joined(separator: "  ") }.joined(separator: "\n")
    }

    static func rows(_ pieces: [Piece]) -> [[Piece]] {
        guard !pieces.isEmpty else { return [] }
        let straight = flat(withPoints(whole(pieces))).sorted { $0.y < $1.y }

        var rows: [[Piece]] = []
        for p in straight {
            // The nearest line that has room for this piece. Its neighbour on the line counts most, because paper bends.
            var best: (row: Int, off: Double)?
            for r in rows.indices.suffix(8) {
                let near = rows[r].min { abs($0.x - p.x) < abs($1.x - p.x) }!
                let off = abs(near.y - p.y)
                let overlaps = rows[r].contains { min($0.x + $0.width / 2, p.x + p.width / 2) - max($0.x - $0.width / 2, p.x - p.width / 2) > 0.3 * min($0.width, p.width) }
                if !overlaps && off < 0.55 * min(near.height, p.height) && off < best?.off ?? .infinity { best = (r, off) }
            }
            if let best { rows[best.row].append(p) } else { rows.append([p]) }
        }
        return rows.sorted { mean($0) < mean($1) }
            .map { $0.sorted { $0.x < $1.x } }
    }

    private static let front = Rx(#"^\(?-?\d{1,4}[.,]?$"#), hundreds = Rx(#"^\d{1,3}$"#)
    private static let cents = Rx(#"^(?:[1lI|L]?([.,])\s?|[1lI|L]?[\-\s.,]{0,3})(\d{2})(\)?-?)$"#), rest = Rx(#"^\d{3}[.,]\d{2}$"#)
    /// Prices with wide gaps are found in two pieces: "49" and ",90", or "1" and "128.69". They are one price when they touch.
    static func whole(_ pieces: [Piece]) -> [Piece] {
        guard let left = pieces.map({ $0.x - $0.width / 2 }).min(), let right = pieces.map({ $0.x + $0.width / 2 }).max() else { return pieces }
        func join(_ all: [Piece], _ first: Rx, _ second: Rx, _ room: Double, _ glue: (String, String) -> String?) -> [Piece] {
            var out = all, i = 0
            while i < out.count {
                let a = out[i]
                if first.hits(a.text), let j = out.indices.first(where: { j in
                    let b = out[j], gap = b.x - b.width / 2 - a.x - a.width / 2
                    return j != i && second.hits(b.text) && gap > -0.6 * a.height && gap < room * a.height && b.x > a.x
                        && abs(b.y - a.y - sin(a.angle) * (b.x - a.x)) < 0.4 * a.height && b.x > (left + right) / 2
                }), let text = glue(a.text, out[j].text) {
                    let b = out[j]
                    var q = a
                    let l = a.x - a.width / 2, r = b.x + b.width / 2
                    q.text = text; q.x = (l + r) / 2; q.width = r - l; q.y = (a.y + b.y) / 2; q.height = max(a.height, b.height); q.trust = min(a.trust, b.trust)
                    q.others = a.others.compactMap { glue($0, b.text) } + b.others.compactMap { glue(a.text, $0) }
                    if let s = a.spot, let t = b.spot { q.spot = s.with(t) }
                    out[i] = q; out.remove(at: j)
                    if j < i { i -= 1 }
                }
                i += 1
            }
            return out
        }
        let points = join(pieces, front, cents, 0.5) { a, b in
            guard front.hits(a), let m = cents.first(b) else { return nil }
            return a.trimmingCharacters(in: CharacterSet(charactersIn: ".,")) + (m[1] ?? ".") + m[2]! + (m[3] ?? "")
        }
        return join(points, hundreds, rest, 0.9) { a, b in hundreds.hits(a) && rest.hits(b) ? a + " " + b : nil }
    }

    private static let amount = Rx(#"^-?\d{1,3}(?: ?\d{3})*[.,]\d{2}$"#)
    private static let faint = Rx(#"^(-?\d{1,4})(?: |[.,] | [.,])(\d{2})$"#)
    /// A faint "100.50" is read as "100 50". Only where the other prices have a point too.
    static func withPoints(_ pieces: [Piece]) -> [Piece] {
        guard pieces.filter({ amount.hits($0.text) }).count > 2 else { return pieces }
        return pieces.map { p in
            var q = p
            q.text = faint.replace(p.text, "$1.$2")
            return q
        }
    }

    /// The pieces as they would lie on flat paper. A receipt that is held in a hand bends: the lines can slope at the top and be
    /// level at the bottom. So every piece slides along the slope of the text around it, to the middle of the photo.
    static func flat(_ pieces: [Piece]) -> [Piece] {
        // Long pieces know best how much the photo is tilted.
        let long = pieces.sorted { $0.width > $1.width }.prefix(max(1, pieces.count / 2))
        let angles = long.map(\.angle).sorted(), tilt = angles[angles.count / 2]
        let turned = pieces.map { p -> Piece in
            var q = p
            q.x = p.x * cos(tilt) + p.y * sin(tilt)
            q.y = p.y * cos(tilt) - p.x * sin(tilt)
            q.angle = p.angle - tilt
            return q
        }
        let heights = turned.map(\.height).sorted(), tall = max(heights[heights.count / 2], 1)
        // One wrong angle must not bend the others, and short pieces have poor ones.
        let guides = turned.filter { abs($0.angle) < 0.35 && $0.width > 4 * $0.height }
        guard guides.count > 2 else { return turned }
        let left = turned.map { $0.x - $0.width / 2 }.min()!, right = turned.map { $0.x + $0.width / 2 }.max()!
        let middle = (left + right) / 2, wide = max(right - left, 1)

        func slope(_ x: Double, _ y: Double) -> Double {
            var sum = 0.0, all = 1e-9
            for g in guides {
                let dy = (g.y + (x - g.x) * tan(g.angle) - y) / (2 * tall)   // how far its line passes from here
                let dx = max(0, abs(g.x - x) - g.width / 2) / (0.5 * wide)
                let weight = g.width / wide * exp(-(dy * dy + dx * dx) / 2)
                sum += weight * tan(g.angle); all += weight
            }
            return sum / all
        }
        return turned.map { p in
            var q = p
            let steps = 12, step = (middle - p.x) / Double(steps)
            for i in 0..<steps { q.y += step * slope(p.x + (Double(i) + 0.5) * step, q.y) }
            return q
        }
    }
    private static func mean(_ row: [Piece]) -> Double { row.reduce(0) { $0 + $1.y } / Double(row.count) }
}
