import Foundation

public struct ReceiptLine: Codable, Hashable, Sendable {
    public var name: String
    public var price: Int
    public init(name: String, price: Int) { self.name = name; self.price = price }
}

/// Turns the text of a receipt into lines and a total, with rules only. The same reader as in server/receipt.js:
/// change both, then run "node fixtures/make.js".
public enum ReceiptParser {
    public struct Result: Sendable, Equatable {
        /// A name that never got a price, and before which item it stands.
        public struct Lost: Sendable, Equatable { public var name: String, at: Int }
        public var items: [ReceiptLine] = []
        public var total: Int?
        public var currency: String?
        public var date: String?
        public var time: String?
        public var store: String?
        /// Lines in the item area without a price.
        public var orphans = 0
        /// Only when the lines do not add up, so that a person can add the price.
        public var lost: [Lost] = []
        public var sum: Int { items.reduce(0) { $0 + $1.price } }
        /// The lines add up to the printed total.
        public var ok: Bool { total != nil && !items.isEmpty && sum == total }
    }

    private static let price = Rx(#"(?:^|\s)(-?\s?[$€£฿]?\s?-?(?:\d{1,3}(?:[ .,'\u00a0]\d{3})+|\d+)[,.]\d{2})['’`´]?(-(?!\S))?(?:\s+-)?\s*(?:kr|nok|sek|dkk|eur|usd|gbp|thb|chf|€|฿|บาท|,-)?\s*[A-Z]?\s*$"#)
    private static let wholePrice = Rx(#"(?:^|\s)[¥￥₩]?\s?(-?\d{1,3}(?:[,.]\d{3})+|-?\d{2,7})\s*(?:円|원|yen|krw|jpy)?\s*$"#)
    private static func word(_ list: String) -> Rx { Rx(#"(?<![\p{L}\p{N}])(?:"# + list + #")(?![\p{L}\p{N}])"#) }
    private static let totalWord = word(#"totalt?|totale|total|sum|summa|summe|totalbeløp|totalsum|estimert\s*kostnad|betale|att\s*betala|betalt|amount\s*due|to\s*pay|totaal|gesamt|gesamtbetrag|zu\s*zahlen|net\s*à\s*payer|importe"#)
    private static let totalAsian = Rx("合計|お会計|합계|รวมทั้?งสิ้?น|ยอดรวม|ยอดสุทธิ|รวมเงิน")
    private static let notTotal = Rx(#"rabatt|discount|ส่?วนลด|小計|s?u?b[\s-]?total|mellomsum|delsum|^\s*(mva|moms|vat|netto|net)(?![\p{L}\p{N}])"#)
    private static let skipWord = word(#"s?u?b[\s-]?total|delsum|mellomsum|mva|moms|vat|mwst|tva|iva|tax\s*incl|netto|brutto|summering|spart|sparte|sparat|du\s*sparer|kortköp|kortkjøp|bankkort|kontant|tillbaka|växel|veksel|change|cash|card|visa|mastercard|amex|belopp|bel[øo]p|rabatter\s*detta|avrunding|öresavrundning|tips?\s*suggest"#)
    private static let skipAsian = Rx("小計|ภาษี|เงินสด|เงินทอน")
    private static let quantityOnly = Rx(#"^\s*\d+(?:[.,]\d+)?\s*(?:(?:st|stk|pcs|x|kg)?\s*[x×*]\s*(?:kr\s*)?|(?:st|stk|pcs)\s*[aáà@]\s*)\d"#)
    /// About another line: how many, a price in brackets, or a bar code.
    private static let detail = Rx(#"^\s*(antall|rabatt)\s*:|\d{8}|/\s?(stk?|kg|pcs)\s*$|\d[.,]\d{2}\s*\)\s*$|^\s*\(\s*\d+(?:[.,]\d+)?\s*[x×*].*\)\s*$"#)
    /// The same, and the price of the line landed on it.
    private static let detailPriced = Rx(#"^(antall|rabatt)\s*:.*\d[.,]\d{2}"#)
    /// "Salgskvittering 1204 28.12.2026 16:30"
    private static let header = Rx(#"(kvittering|kvitto|receipt).*\d{1,2}[./-]\d{1,2}[./-]\d{2,4}"#)
    /// "2 stk á", when the rest of the line was read apart
    private static let quantityPart = Rx(#"^\d+\s*(st|stk|pcs)\s*[aáàâ@]?$"#)
    /// "VARE  MVA%  SUM"
    private static let vatHeading = Rx(#"\b(vare|varer|beskrivelse|artikkel)\b.*\bmva\b"#)
    private static let vatThousand = Rx(#"^\s*(?:12|15|25) (\d{3}[.,]\d{2})$"#)
    private static let vatBehind = Rx(#"\s+(?:0|12|15|25)\s*%?$|\s{2,}\d{1,4}\s*%?$"#)
    private static let cardPaid = Rx(#"^(kort\s?betaling|terminal\s?betaling|betalings?terminal|bank\s?axept|bank)\s*(\(\s*emv\s*\))?\s*:?\s*(nok|kr)?$"#)
    /// "BANANAS 15%", "CUCUMBER  28.90 kr/stk", "Cola (@64,00)"
    private static let behind = Rx(#"\s+(?:0|12|15|25)\s?%$|\s{2,}\d+[.,]\d{2}\s*kr\s?/\s?(?:stk?|kg)$|\s*\(\D?\d+[.,]\d{2}\)$"#)
    private static let countLine = Rx(#"^antall\s*:"#)
    /// "(1 x 19,90)"
    private static let inBrackets = Rx(#"^\(\s*\d+(?:[.,]\d+)?\s*[x×*].*\)$"#)
    private static let times = Rx(#"^\s*(\d+)\s*(?:st|stk|pcs)?\s*[x×*]\s*(\d+[.,]\d{2})(?!\d)"#)
    /// "2 stk á 49,90 kr  99,80"
    private static let countedAt = Rx(#"^\s*(\d+)\s*(?:st|stk|pcs)?\s*[x×*aáàâ@]\s*(\d+[.,]\d{2})\s"#)
    private static func oneDigit(_ a: Int, _ b: Int) -> Bool { let x = String(a), y = String(b); return x.count == y.count && zip(x, y).count { $0 != $1 } == 1 }
    private static let part = Rx(#"\d+(?:[ .]\d{3})*[.,]\d{2}(?!\d)"#)
    /// The price of a group of lines whose own prices are in brackets.
    private static let mix = Rx(#"^su[mn]\s+[mn]ix(?![\p{L}\p{N}])"#)
    private static let payment = word(#"bank|bank\s?axept|kort|kort\s?betaling|betalingsterminal|vipps|swish|bankkort|card|visa|mastercard|amex|cash|kontant"#)
    private static let tip = Rx(#"^\s*(tips?|driks)\s*:?\s*$"#)
    /// The second half of a long name.
    private static let small = Rx(#"^\p{Ll}"#, caseless: false)
    /// "100g", "5x140g"
    private static let size = Rx(#"^\d+\s?(g|kg|ml|cl|dl|l|cm|pk|stk)(?![\p{L}\p{N}])|^\d+\s?x\s?\d+\s?(g|kg|ml|cl|dl|l)(?![\p{L}\p{N}])"#, caseless: false)
    private static let pack = Rx(#"^\d+\s?x\s?\d+\s?(g|kg|ml|cl|dl|l)(?![\p{L}\p{N}])"#, caseless: false)
    private static let space = Rx(#"\s"#)
    private static let word3 = Rx(#"\p{L}{3}"#)
    private static func continues(_ l: String) -> Bool { small.hits(l) || size.hits(l) }
    private static func goesOn(_ l: String, _ o: Open) -> Bool { continues(l) && (!continues(o.name) || (size.hits(l) && !space.hits(l))) }
    private static let countInFront = Rx(#"^\d{1,2}[.,]00\s+(?=\S)"#)
    private static let countOrThousand = Rx(#"^\s*\d{1,2} (\d{3}[.,]\d{2})$"#)
    private static let number = Rx(#"^\d{1,3}$"#)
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

    /// A product line printed without a price.
    private final class Open {
        var name: String, line: Int
        let at: Int, inside: Bool
        let above: Open?        // the line right above, also without a price
        var front: String?      // the same for the first item, where the header can be right above
        init(_ name: String, at: Int, line: Int, inside: Bool, above: Open? = nil) { self.name = name; self.at = at; self.line = line; self.inside = inside; self.above = above }
    }

    private static let long = Rx(#"\p{L}{3,}"#)
    /// "LøK", "KJøTTDEIG": small letters inside a word in capitals are read wrong.
    static func capitals(_ s: String) -> String {
        long.all(s).reduce(s) { s, w in
            guard w.first!.isUppercase, w.count(where: \.isUppercase) * 2 > w.count, w != w.uppercased() else { return s }
            return s.replacingOccurrences(of: w, with: w.uppercased())
        }
    }

    public static func parse(_ text: String, hint: String?) -> Result {
        var r = Result()
        r.currency = currency(in: text, hint: hint)
        let whole = withoutDecimals.contains(r.currency ?? "")
        var others: [Int?] = []     // the other price a line can have: "PRINTER 1 399,00" can be one printer for 399
        var paid: (price: Int, items: Int, orphans: Int)?
        var orphan: Open?
        var last: Open?             // the name that a price on a line of its own belongs to
        var open: [Open] = []       // names without a price since the last item
        var lost: [Open] = []       // the names that never got a price
        var slipped: (price: Int, line: Int)?   // a price that was printed on the next line, but landed on the one above
        var held: [Int] = []        // prices on a line of their own, printed before their name
        var next: Bool?             // true after "Total", false after "VAT": what a price on a line of its own is then
        var label: (name: String, line: Int)?   // "TILBUD VITAMILK Soy milk": a promo label, or the first half of a name
        var first: String?, joins = 0           // what may be the first half of the first name, and how often this receipt breaks its names
        var aboves: [Open?] = []                // for every item, a long line without a price right above it
        var vatColumn = false, vat: [Int] = [], card: [Int] = []    // the VAT table and the payment, for when the line with the total was not read
        var closed = false          // below the total or the payment
        var counted = false, twice: Int?   // "1", "799,00", "799,00": a number, the price of one and the price of the line
        func clean(_ l: String) -> String { bars.replace(l, " ").trimmingCharacters(in: .whitespacesAndNewlines) }
        func match(_ l: String) -> Rx.Match? { (whole ? wholePrice : price).first(l) }
        func value(_ m: Rx.Match) -> Int? { amount(m[1] ?? "", whole: whole).map { !whole && m[2] != nil ? -abs($0) : $0 } }
        func add(_ name: String, _ price: Int, _ m: Rx.Match? = nil, above: Open? = nil, times: Int? = nil) {
            let short = behind.replace(name, "")
            r.items.append(ReceiptLine(name: capitals(short.isEmpty ? name : short), price: price))
            others.append(whole ? nil : m.flatMap { countOrThousand.first($0[1] ?? "") }.flatMap { amount($0[1] ?? "", whole: false) } ?? times.flatMap { oneDigit($0, price) ? $0 : nil })
            aboves.append(above.flatMap { $0.inside && $0.name.utf16.count >= 20 ? $0 : nil })
            last = nil; next = nil; twice = nil; open = []; counted = false
        }
        func wait(_ o: Open) { orphan = o; r.orphans += 1; open.append(o); lost.append(o) }
        func found(_ o: Open) {     // it has a price after all
            lost.removeAll { $0 === o }
            if o.inside { r.orphans -= 1 }
            if orphan === o { orphan = nil }
            if let f = o.front, r.items.isEmpty { first = f }
        }
        let lines = text.components(separatedBy: "\n")
        let start = lines.firstIndex { separator.hits($0) }
        var end = lines.count
        for (i, raw) in lines.enumerated() {
            let line = clean(raw)
            if line.isEmpty { continue }
            let m = match(line)
            let inside = start.map { i > $0 } ?? !r.items.isEmpty   // in the item area, after the header line
            if let l = label, l.line == i - 1, continues(line) {
                let o = Open(l.name, at: r.items.count, line: l.line, inside: inside)
                last = o
                if inside { wait(o) }
            }
            if quantityOnly.hits(raw), !pack.hits(line) {   // "2st*18,50 37,00": the price of the line above when that had none, otherwise only a detail
                if let value = m.flatMap(value), let o = last {
                    let t = whole ? nil : times.first(raw).flatMap { t in amount(t[2]!, whole: false).flatMap { u in Int(t[1]!).map { $0.multipliedReportingOverflow(by: u).partialValue } } }   // "3 * 19,99  58,97" is 59,97
                    found(o); add(o.name, value, above: o.above, times: t)
                } else if !whole, let m, let value = value(m), let c = countedAt.first(line), let one = amount(c[2]!, whole: false), let before = r.items.last?.price,
                          Int(c[1]!).map({ $0.multipliedReportingOverflow(by: one).partialValue }) == before, value != before, m.before.contains(c[2]!) {
                    slipped = (value, i)   // "CHOCOLATE 99,80", "2 stk á 49,90 kr  49,90", "BREAD": the 99,80 was for these two, so the 49,90 is for the bread
                }
                continue
            }
            if vatHeading.hits(line) { vatColumn = true }
            guard let m else {
                if quantityPart.hits(line) { if let o = last, o.line == i - 1 { o.line = i }; continue }
                if detail.hits(raw) || onlyLines.hits(line) { continue }
                if isTotal(line) || isSkip(line) { next = isTotal(line); last = nil; continue }
                if closed { continue }
                if !letter.hits(line) { if number.hits(line) { counted = true }; continue }
                if promo.hits(line), line.utf16.count <= 40, word3.hits(promo.replace(line, "")), !line.contains("%") { label = (line, i) }
                if line.utf16.count > 40 || promo.hits(line) || discountHeading.hits(line) || (!r.items.isEmpty && line.utf16.count < 2) { continue }
                next = nil; counted = false
                if let s = slipped, s.line == i - 1 { add(line, s.price); continue }
                if inside, !held.isEmpty { add(line, held.removeFirst()); continue }
                // "Antall: 2 stk 100,50" was nobody's price: from there on every price landed one line too high, down to this name without one.
                if inside, let slip = r.items.firstIndex(where: { countLine.hits($0.name) }), r.items.count - slip <= 12 {
                    let run = Array(r.items[slip...])
                    r.items.removeSubrange(slip...); others.removeSubrange(slip...); aboves.removeSubrange(slip...)
                    for (n, p) in zip(run.dropFirst().map(\.name) + [line], run.map(\.price)) { add(n, p) }
                    continue
                }
                let near = last.flatMap { $0.line == i - 1 ? $0 : nil }
                if let o = near, o.inside, goesOn(line, o) {
                    o.name += " " + line; o.line = i; joins += 1
                    continue
                }
                let o = Open(line, at: r.items.count, line: i, inside: inside, above: near)
                if let near, !inside, goesOn(line, near) { o.front = near.name }
                last = o
                if inside { wait(o) }
                continue
            }
            guard var value = value(m) else { continue }
            var name = countInFront.replace(quantityBehind.replace(m.before, ""), "").trimmingCharacters(in: .whitespacesAndNewlines)
            if name.isEmpty, !whole {   // a price on a line of its own
                if closed, !card.isEmpty { continue }   // "Total" is a column of the VAT table there
                if next == true { r.total = value; end = i + 1; break }
                if next != nil || twice == value { next = nil; twice = nil; continue }
                if let o = last {
                    let again = counted ? value : nil
                    found(o); add(o.name, value, above: o.above); twice = again
                } else if !r.items.isEmpty { held.append(value) }
                continue
            }
            var ownPrice = false
            if vatColumn {   // "WASHING POWDER 25 129,00": 25 % VAT, not 25 thousand
                if let own = vatThousand.first(m[1] ?? "").flatMap({ amount($0[1] ?? "", whole: false) }) { value = own; ownPrice = true } else { name = vatBehind.replace(name, "") }
            }
            if header.hits(name) { continue }
            let parts = part.all(name).compactMap { amount($0, whole: false) }
            if inBrackets.hits(name), last == nil, let above = r.items.last {   // "(1 x 19,90)  44,90": the price of the name below
                if value != above.price { held.append(value) }
                continue
            }
            if !parts.isEmpty, !word3.hits(name) {   // only amounts: "49,90 kr  99,80" is about the name above, "395,46 91,04 486,50" is the VAT table
                if isVatRow(name, value) { vat.append(value); last = nil }
                else if let o = last { found(o); add(o.name, value, above: o.above) }
                continue
            }
            if detailPriced.hits(name) {
                if let o = last { found(o); add(o.name, value, above: o.above) } else if !r.items.isEmpty { held.append(value) }
                continue
            }
            if mix.hits(line) {
                let of = open.first ?? last
                open.forEach(found)
                add(of?.name ?? name, value)
                continue
            }
            if isTotal(line) { r.total = value; end = i + 1; break }
            if !r.items.isEmpty, payment.hits(line), r.sum == value { paid = paid ?? (value, r.items.count, r.orphans); continue }
            if !r.items.isEmpty, cardPaid.hits(name) {
                if r.items.count > 2, r.items.last?.price == value { r.items.removeLast(); others.removeLast(); aboves.removeLast() }   // the line with the total, misread
                card.append(value); last = nil; closed = true; continue
            }
            if closed { continue }
            if isSkip(line) || name.isEmpty { last = nil; continue }
            if timeName.hits(name) || isoDate.hits(line) { continue }
            var above = last.flatMap { $0.line == i - 1 ? $0 : nil }
            if let o = above, !letter.hits(name) || (o.inside && goesOn(name, o)) {
                found(o); name = o.name + " " + name; above = o.above; joins += 1
            } else if let o = above, r.items.isEmpty, goesOn(name, o) { first = o.name }
            if !letter.hits(name) { continue }
            if value == 0 { last = nil; continue }
            // A tilted photo: every price landed one line too high, from a line without a price down to a promo label
            // that normally has none. Move those prices back down.
            if promo.hits(name), let o = orphan, r.items.count - o.at <= 12 {
                let run = Array(r.items[o.at...])
                r.items.removeSubrange(o.at...); others.removeSubrange(o.at...); aboves.removeSubrange(o.at...)
                found(o)
                for (n, p) in zip([o.name] + run.map(\.name), run.map(\.price) + [value]) { add(n, p) }
                continue
            }
            add(name, value, ownPrice ? nil : m, above: above)
        }
        if r.total == nil, let paid {   // no total, only the payment
            r.total = paid.price; r.orphans = paid.orphans
            r.items.removeSubrange(paid.items...); others.removeSubrange(paid.items...)
        }
        if r.total == nil { r.total = total(vat: vat, card: card, sum: r.sum) }
        if let total = r.total {
            var less = 0
            for (item, other) in zip(r.items, others) { if let other { less += item.price - other } }
            if less != 0, r.sum - total == less { for (i, o) in others.enumerated() { if let o { r.items[i].price = o } } }
            if !held.isEmpty, total - r.sum == held.reduce(0, +) {
                r.items += held.map { ReceiptLine(name: "?", price: $0) }
                r.orphans += held.count
            }
            // A tip written below the total
            let tips = lines[end...].map(clean).compactMap(match).filter { tip.hits($0.before) }.compactMap(value)
            if !r.items.isEmpty, tips.count == 1, tips[0] > 0, [0, tips[0]].contains(total - r.sum) {
                if r.sum == total { r.total = total + tips[0] }
                r.items.append(ReceiptLine(name: "Tips", price: tips[0]))
            }
        }
        // The first name can start above the first price. Believed when other names on this receipt go over two lines.
        if let first, joins > 0, !r.items.isEmpty { r.items[0].name = first + " " + r.items[0].name }
        // All prices are there, so a long line without one is the first half of the name below it.
        if r.ok {
            for (n, o) in aboves.enumerated() where n < r.items.count {
                if let o { r.items[n].name = o.name + " " + r.items[n].name; r.orphans -= 1 }
            }
        }
        if !r.ok, !r.items.isEmpty {
            r.lost = lost.filter { $0.at < r.items.count + (r.total == nil ? 0 : 1) }.map { o in
                let short = behind.replace(o.name, "")
                return .init(name: capitals(short.isEmpty ? o.name : short), at: o.at)
            }
        }
        (r.date, r.time) = when(text)
        r.store = store(text)
        return r
    }

    private static let rate = Rx(#"^\d+ "#)
    /// "25 317,20 79,30 396,50": the VAT percent, what is taxed, the VAT, and both together.
    static func isVatRow(_ before: String, _ all: Int) -> Bool {
        let parts = part.all(before).suffix(2)
        guard parts.count == 2, let tax = amount(parts.last!, whole: false) else { return false }
        return [parts.first!, rate.replace(parts.first!, "")].contains { amount($0, whole: false).map { $0 + tax == all } ?? false }   // "25 317,20" is not 25 thousand
    }
    /// The last amount of a line of the VAT table.
    static func vatRow(_ line: String) -> Int? {
        guard let m = price.first(line), let all = amount(m[1] ?? "", whole: false), !word3.hits(m.before), isVatRow(m.before, all) else { return nil }
        return all
    }
    /// The VAT table has a line for every rate and mostly one for all of them, and any of those can be missing.
    static func total(vat: [Int], card: [Int], sum: Int) -> Int? {
        let all = vat.reduce(0, +), most = max(0, vat.max() ?? 0)
        let may = (all == 2 * most ? [most] : [all, most]) + card
        return may.filter { $0 > 0 }.reduce(nil) { a, v in a.map { abs(v - sum) < abs($0 - sum) ? v : $0 } ?? v }
    }

    private static let yearFirst = Rx(#"\b(20\d{2})[-./](\d{1,2})[-./](\d{1,2})\b"#)
    private static let yearLast = Rx(#"\b(\d{1,2})[./-](\d{1,2})[./-](20\d{2}(?=\b|[0-2]\d:)|\d{2}\b)"#)
    private static let yearLastApart = Rx(#"\b([0-3]?\d) ([01]?\d) (20\d{2})\b"#)   // "28 12 2026"
    private static let clock = Rx(#"(?:(?<![\d:])|(?<=[./-]20\d{2}))([01]?\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?(?![\d:])"#)
    private static let clockDot = Rx(#"(?:kl|klokken|tid|time)[.:]?\s*([01]?\d|2[0-3])\.([0-5]\d)(?!\d|\.\d)"#)
    private static let half = Rx(#"^\s*([ap])\.?m\b"#)

    static func when(_ text: String) -> (String?, String?) {
        func two(_ n: Int) -> String { n < 10 ? "0\(n)" : "\(n)" }
        var date: String?, time: String?
        var y = 0, mo = 0, d = 0
        if let m = yearFirst.first(text) { y = Int(m[1]!)!; mo = Int(m[2]!)!; d = Int(m[3]!)! }
        else if let m = yearLast.first(text) ?? yearLastApart.first(text) { y = Int(m[3]!)!; if y < 100 { y += 2000 }; mo = Int(m[2]!)!; d = Int(m[1]!)! }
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
