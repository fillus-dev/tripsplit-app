import Foundation

public struct ReceiptLine: Codable, Hashable, Sendable {
    public var name: String
    public var price: Int
    public init(name: String, price: Int) { self.name = name; self.price = price }
}

/// Turns the text of a receipt into lines and a total, with rules only. The same reader as in server/ai.js:
/// change both, then run "node fixtures/make.js".
public enum ReceiptParser {
    public struct Result: Sendable, Equatable {
        public var items: [ReceiptLine] = []
        public var total: Int?
        public var currency: String?
        public var date: String?
        public var time: String?
        public var store: String?
        /// Lines in the item area without a price.
        public var orphans = 0
        public var sum: Int { items.reduce(0) { $0 + $1.price } }
        /// The lines add up to the printed total.
        public var ok: Bool { total != nil && !items.isEmpty && sum == total }
    }

    private static let price = Rx(#"(?:^|\s)(-?\s?[$€£฿]?\s?-?(?:\d{1,3}(?:[ .,'\u00a0]\d{3})+|\d+)[,.]\d{2})(-(?!\S))?(?:\s+-)?\s*(?:kr|nok|sek|dkk|eur|usd|gbp|thb|chf|€|฿|บาท|,-)?\s*[A-Z]?\s*$"#)
    private static let wholePrice = Rx(#"(?:^|\s)[¥￥₩]?\s?(-?\d{1,3}(?:[,.]\d{3})+|-?\d{2,7})\s*(?:円|원|yen|krw|jpy)?\s*$"#)
    private static func word(_ list: String) -> Rx { Rx(#"(?<![\p{L}\p{N}])(?:"# + list + #")(?![\p{L}\p{N}])"#) }
    private static let totalWord = word(#"totalt?|totale|total|sum|summa|summe|totalbeløp|totalsum|estimert\s*kostnad|å\s*betale|att\s*betala|betalt|amount\s*due|to\s*pay|totaal|gesamt|gesamtbetrag|zu\s*zahlen|net\s*à\s*payer|importe"#)
    private static let totalAsian = Rx("合計|お会計|합계|รวมทั้งสิ้น|ยอดรวม|ยอดสุทธิ|รวมเงิน")
    private static let notTotal = Rx(#"rabatt|discount|ส่วนลด|小計|sub[\s-]?total|mellomsum|delsum"#)
    private static let skipWord = word(#"sub[\s-]?total|delsum|mellomsum|mva|moms|vat|mwst|tva|iva|tax\s*incl|netto|brutto|summering|spart|sparte|sparat|du\s*sparer|kortköp|kortkjøp|bankkort|kontant|tillbaka|växel|veksel|change|cash|card|visa|mastercard|amex|belopp|beløp|rabatter\s*detta|avrunding|öresavrundning|tips?\s*suggest"#)
    private static let skipAsian = Rx("小計|ภาษี|เงินสด|เงินทอน")
    private static let quantityOnly = Rx(#"^\s*\d+(?:[.,]\d+)?\s*(?:st|stk|pcs|x|kg)?\s*[x×*]\s*\d"#)
    private static let promo = Rx(#"^(wow\s*pris|kampanj|kampanje|tilbud|erbjudande|extrapris|medlemspris|klubbpris|superpris|veckans\s*pris|ukens\s*pris|lavpris|nedsatt|rea)(?![\p{L}\p{N}])"#)
    private static let letter = Rx(#"[a-zà-ÿæøåäöü\u0e00-\u0e7f\u3040-\u9fff\uac00-\ud7af]"#)
    private static let separator = Rx(#"^\s*[-=_]{8,}\s*$"#)
    private static let onlyLines = Rx(#"^[-=_\s]+$"#)
    private static let discountHeading = Rx(#"^(rabatter|discounts?)\s*$"#)
    private static let quantityBehind = Rx(#"\s*\d+(?:[.,]\d+)?\s*(?:st|stk|pcs)?\s*[x×*]\s*\d+(?:[.,]\d{2})?\s*$"#)
    private static let timeName = Rx(#"^(\d{1,2}[.:]\d{2}|(kl|klokken|tid|time)[.:]?$)"#)
    private static let isoDate = Rx(#"\d{4}-\d{2}-\d{2}"#)
    private static let bars = Rx(#"[|*]+"#)
    private static let cardLine = Rx(#"\*{4}|\b(AID|TVR|TSI|ARC|Term(inal)?\s*:|Ref(nr)?\s*[/:])"#)
    private static let currencyCode = Rx(#"\b(NOK|SEK|DKK|EUR|USD|GBP|JPY|THB|KRW|ISK|CHF|PLN)\b"#, caseless: false)
    private static let withoutDecimals: Set<String> = ["JPY", "KRW", "ISK", "HUF", "IDR", "VND", "CLP"]

    private static func isTotal(_ l: String) -> Bool { (totalWord.hits(l) || totalAsian.hits(l)) && !notTotal.hits(l) }
    private static func isSkip(_ l: String) -> Bool { skipWord.hits(l) || skipAsian.hits(l) }

    /// Lines about the payment card are never needed and never kept.
    public static func redact(_ text: String) -> String { text.components(separatedBy: "\n").filter { !cardLine.hits($0) }.joined(separator: "\n") }

    static func amount(_ s: String, whole: Bool) -> Int? {
        let t = s.filter { "0123456789,.-".contains($0) }
        if whole { return Int(t.filter { $0 != "," && $0 != "." }).map { $0 * 100 } }
        guard let cut = t.lastIndex(where: { $0 == "," || $0 == "." }) else { return Int(t).map { $0 * 100 } }
        return Double(t[..<cut].filter { $0 != "," && $0 != "." } + "." + t[t.index(after: cut)...]).map { Int(($0 * 100).rounded()) }
    }

    public static func currency(in text: String, hint: String?) -> String? {
        if let m = currencyCode.first(text) { return m[1] }
        if text.contains(where: { "¥￥円".contains($0) }) { return "JPY" }
        if text.contains("₩") || text.contains("원") { return "KRW" }
        if Rx("฿|บาท").hits(text) { return "THB" }
        if text.contains("€") { return "EUR" }
        if text.contains("£") { return "GBP" }
        return hint
    }

    public static func parse(_ text: String, hint: String?) -> Result {
        var r = Result()
        r.currency = currency(in: text, hint: hint)
        let whole = withoutDecimals.contains(r.currency ?? "")
        var orphan: (name: String, at: Int, line: Int)?
        let lines = text.components(separatedBy: "\n")
        let start = lines.firstIndex { separator.hits($0) }
        for (i, raw) in lines.enumerated() {
            let line = bars.replace(raw, " ").trimmingCharacters(in: .whitespacesAndNewlines)
            if line.isEmpty { continue }
            let m = (whole ? wholePrice : price).first(line)
            let value = m.flatMap { m in amount(m[1] ?? "", whole: whole).map { !whole && m[2] != nil ? -abs($0) : $0 } }
            if quantityOnly.hits(raw) {   // "2st*18,50 37,00": the price of the line above when that had none, otherwise only a detail
                if let value, let o = orphan, o.line == i - 1 {
                    r.items.append(ReceiptLine(name: o.name, price: value))
                    orphan = nil; r.orphans -= 1
                }
                continue
            }
            guard let m else {
                if start.map({ i > $0 }) ?? !r.items.isEmpty, letter.hits(line), line.utf16.count <= 40, !isSkip(line), !isTotal(line),
                   !promo.hits(line), !onlyLines.hits(line), !discountHeading.hits(line) {
                    orphan = (line, r.items.count, i); r.orphans += 1
                }
                continue
            }
            guard let value else { continue }
            let name = quantityBehind.replace(m.before, "").trimmingCharacters(in: .whitespacesAndNewlines)
            if isTotal(line) { r.total = value; break }
            if isSkip(line) || name.isEmpty || !letter.hits(name) || timeName.hits(name) || isoDate.hits(line) { continue }
            // A tilted photo: every price landed one line too high, from a line without a price down to a promo label
            // that normally has none. Move those prices back down.
            if promo.hits(name), let o = orphan, r.items.count - o.at <= 12 {
                let run = Array(r.items[o.at...])
                r.items.removeSubrange(o.at...)
                r.items.append(ReceiptLine(name: o.name, price: run.first?.price ?? value))
                for (k, it) in run.enumerated() { r.items.append(ReceiptLine(name: it.name, price: k + 1 < run.count ? run[k + 1].price : value)) }
                orphan = nil; r.orphans -= 1
                continue
            }
            r.items.append(ReceiptLine(name: name, price: value))
        }
        (r.date, r.time) = when(text)
        r.store = store(text)
        return r
    }

    private static let yearFirst = Rx(#"\b(20\d{2})[-./](\d{1,2})[-./](\d{1,2})\b"#)
    private static let yearLast = Rx(#"\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2}|\d{2})\b"#)
    private static let clock = Rx(#"(?<![\d:])([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?![\d:])"#)
    private static let clockDot = Rx(#"(?:kl|klokken|tid|time)[.:]?\s*([01]?\d|2[0-3])\.([0-5]\d)(?!\d|\.\d)"#)
    private static let half = Rx(#"^\s*([ap])\.?m\b"#)

    static func when(_ text: String) -> (String?, String?) {
        func two(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }
        var date: String?, time: String?
        var y = 0, mo = 0, d = 0
        if let m = yearFirst.first(text) { y = Int(m[1]!)!; mo = Int(m[2]!)!; d = Int(m[3]!)! }
        else if let m = yearLast.first(text) { y = Int(m[3]!)!; if y < 100 { y += 2000 }; mo = Int(m[2]!)!; d = Int(m[1]!)! }
        if mo > 12 && d <= 12 { swap(&mo, &d) }   // 12/25/2026: the month comes first in the USA
        if y > 0, (1...12).contains(mo), (1...31).contains(d) { date = "\(y)-\(two(mo))-\(two(d))" }
        if let m = clock.first(text) ?? clockDot.first(text) {
            var h = Int(m[1]!)!
            if h <= 12, let a = half.first(m.after) { h = h % 12 + (a[1]!.lowercased() == "p" ? 12 : 0) }
            time = "\(two(h)):\(m[2]!)"
        }
        return (date, time)
    }

    private static let notStore = Rx(#"org\.?\s*n|tel|www|http|@|kvitto|kvittering|datum|dato|kassa|kassør|kassör|\d{5,}"#)
    private static let spaces = Rx(#"\s+"#)
    static func store(_ text: String) -> String? {
        text.components(separatedBy: "\n").map { $0.trimmingCharacters(in: .whitespacesAndNewlines) }.filter { !$0.isEmpty }.prefix(6)
            .first { letter.hits($0) && !price.hits($0) && !wholePrice.hits($0) && !notStore.hits($0) && $0.utf16.count <= 40 }
            .map { spaces.replace($0, " ") }
    }

    /// Photos are parts of one long receipt, separate receipts, or both. A photo with a total ends its receipt.
    public static func group(_ texts: [String], hint: String?) -> [(photos: [Int], text: String)] {
        var out: [[(Int, String)]] = [], open: [(Int, String)] = []
        for (i, t) in texts.enumerated() {
            open.append((i + 1, t))
            if parse(t, hint: hint).total != nil { out.append(open); open = [] }
        }
        if !open.isEmpty { out.append(open) }
        return out.map { ($0.map(\.0), merge($0.map(\.1))) }
    }
    /// Leaves out what the next photo shows again.
    static func merge(_ texts: [String]) -> String {
        var lines = texts[0].components(separatedBy: "\n")
        for t in texts.dropFirst() {
            let next = t.components(separatedBy: "\n"), most = min(15, lines.count, next.count)
            let cut = most < 2 ? 0 : (2...most).reversed().first { lines.suffix($0).elementsEqual(next.prefix($0)) } ?? 0
            lines += next.dropFirst(cut)
        }
        return lines.joined(separator: "\n")
    }

    private static let spacedThousand = Rx(#"(\d)[\s\u00a0\u202f'](?=\d{3}(?:[.,]\d{1,2})?(?!\d))"#)
    private static let markedThousand = Rx(#"(\d)[.,](?=\d{3}[.,]\d{1,2}(?!\d))"#)
    private static let decimalComma = Rx(#"(\d),(\d{1,2})(?!\d)"#)
    private static let anyNumber = Rx(#"\d+(?:\.\d{1,2})?"#)
    /// Every amount in the text, to catch a model that "reads" one that is not there.
    static func amounts(in text: String) -> Set<Int> {
        let t = decimalComma.replace(markedThousand.replace(spacedThousand.replace(text, "$1"), "$1"), "$1.$2")
        return Set(anyNumber.all(t).compactMap { Double($0).map { Int(($0 * 100).rounded()) } })
    }
}

/// A regular expression that acts like the one in JavaScript.
/// One difference: a set must not begin with a colon, "[:." is an error here.
struct Rx: @unchecked Sendable {   // NSRegularExpression may be used from any thread
    private let rx: NSRegularExpression
    struct Match {
        let before: String, after: String
        fileprivate let groups: [String?]
        subscript(i: Int) -> String? { groups[i] }
    }
    init(_ pattern: String, caseless: Bool = true) { rx = try! NSRegularExpression(pattern: pattern, options: caseless ? [.caseInsensitive] : []) }
    private func all(_ s: NSString) -> NSRange { NSRange(location: 0, length: s.length) }
    func hits(_ s: String) -> Bool { rx.firstMatch(in: s, range: all(s as NSString)) != nil }
    func replace(_ s: String, _ with: String) -> String { rx.stringByReplacingMatches(in: s, range: all(s as NSString), withTemplate: with) }
    func all(_ s: String) -> [String] { rx.matches(in: s, range: all(s as NSString)).map { (s as NSString).substring(with: $0.range) } }
    func first(_ s: String) -> Match? {
        let n = s as NSString
        guard let m = rx.firstMatch(in: s, range: all(n)) else { return nil }
        return Match(before: n.substring(to: m.range.location), after: n.substring(from: m.range.location + m.range.length),
                     groups: (0..<m.numberOfRanges).map { m.range(at: $0).location == NSNotFound ? nil : n.substring(with: m.range(at: $0)) })
    }
}
