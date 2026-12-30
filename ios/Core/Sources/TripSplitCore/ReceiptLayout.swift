import Foundation

/// Puts the pieces of text found in a photo back into the lines of the receipt: "MILK" on the left and "21,90" on the right are one line.
public enum ReceiptLayout {
    /// The middle of a piece and its size, in pixels, y growing downwards. `angle` is that of its baseline, in radians.
    public struct Piece: Sendable {
        public var text: String, x: Double, y: Double, width: Double, height: Double, angle: Double
        public init(text: String, x: Double, y: Double, width: Double, height: Double, angle: Double = 0) {
            self.text = text; self.x = x; self.y = y; self.width = width; self.height = height; self.angle = angle
        }
    }

    public static func lines(_ pieces: [Piece]) -> String {
        guard !pieces.isEmpty else { return "" }
        // Long pieces know best how much the photo is tilted.
        let long = pieces.sorted { $0.width > $1.width }.prefix(max(1, pieces.count / 2)).map(\.angle).sorted()
        let tilt = long[long.count / 2]
        let straight = pieces.map { p -> Piece in
            var q = p
            q.x = p.x * cos(tilt) + p.y * sin(tilt)
            q.y = p.y * cos(tilt) - p.x * sin(tilt)
            return q
        }.sorted { $0.y < $1.y }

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
            .map { $0.sorted { $0.x < $1.x }.map(\.text).joined(separator: "  ") }
            .joined(separator: "\n")
    }
    private static func mean(_ row: [Piece]) -> Double { row.reduce(0) { $0 + $1.y } / Double(row.count) }
}
