import Foundation

public struct ScannedReceipt: Sendable, Equatable {
    /// Which photos show it, counted from 1.
    public var photos: [Int]
    public var items: [ReceiptLine]
    public var total: Int?
    public var currency: String?
    public var date: String?
    public var time: String?
    public var store: String?
    public var category: Category?
    /// Something does not add up: a person should look.
    public var check: Bool
    /// Where every item is on the photos, as far as it could be found again.
    public var spots: [ReceiptSpot?] = []
    /// The items that a person should look at first.
    public var unsure: Set<Int> = []

    /// What a language model made of the text, when the rules were not enough.
    public struct Guess: Sendable {
        public var items: [ReceiptLine], total: Int?
        public init(items: [ReceiptLine], total: Int?) { self.items = items; self.total = total }
    }

    public static func read(texts: [String], hint: String?, model: (String) async -> Guess?) async -> [ScannedReceipt] {
        var out: [ScannedReceipt] = []
        for g in ReceiptParser.group(texts.map(ReceiptParser.redact), hint: hint) {
            var p = ReceiptParser.parse(g.text, hint: hint)
            if !p.ok, let guess = await model(g.text) {
                // Never trust a model with an amount that is not in the photo, and only take its answer when it adds up.
                let seen = ReceiptParser.amounts(in: g.text)
                let sum = guess.items.reduce(0) { $0 + $1.price }
                if let total = guess.total, total == sum, !guess.items.isEmpty, seen.contains(abs(total)), guess.items.allSatisfy({ seen.contains(abs($0.price)) }) {
                    p.items = guess.items; p.total = total; p.orphans = 0; p.lost = []
                }
            }
            if p.items.isEmpty && p.total == nil { continue }
            var items = p.items
            for o in p.lost.reversed() { items.insert(ReceiptLine(name: o.name, price: 0), at: o.at) }   // names without a price stay on the list
            let one = ScannedReceipt(photos: g.photos, items: items, total: p.total, currency: p.currency, date: p.date, time: p.time,
                                     store: p.store, category: category(of: p.store), check: !p.ok || p.orphans > 0)
            // Two photos of the same receipt: keep the better reading.
            if let twin = out.firstIndex(where: { $0.total != nil && $0.total == one.total && (($0.date != nil && $0.date == one.date && $0.time == one.time) || ($0.store != nil && $0.store == one.store)) }) {
                let better = (one.check ? 0 : 1, one.items.count) > (out[twin].check ? 0 : 1, out[twin].items.count)
                let photos = Array(Set(out[twin].photos + one.photos)).sorted()
                if better { out[twin] = one }
                out[twin].photos = photos
            } else {
                out.append(one)
            }
        }
        return out
    }

    private static let shops: [(Rx, Category)] = [
        (Rx(#"rema|kiwi|coop|eurocash|citygross|tempo\b|meny|spar|joker|bunnpris|extra|obs|\bica\b|willys|hemköp|lidl|netto|føtex|bilka|narvesen|7-eleven|deli de luca|matkroken|\boda\b|tesco|aldi|carrefour|big c|lotus|lawson|familymart"#), .food),
        (Rx(#"vinmonopol|systembolag|\bpub\b|\bbar\b|bryggeri|brewery"#), .drink),
        (Rx(#"restaurant|restaurang|ร้านอาหาร|ครัว|kafe|café|cafe|kitchen|diner|sushi|pizza|burger|mcdonald|peppes|egon|kebab|grill|thai|wok|bakeri|baker"#), .food),
        (Rx(#"ikea|clas ohlson|jula|biltema|\bxxl\b|elkjøp|power|normal|europris|rusta|nille|søstrene|h&m|cubus|apotek|boots|pharmacy|kitch|jernia|plantasjen|byggmakker|maxbo|montér"#), .shop),
        (Rx(#"circle k|\besso\b|shell|uno-x|\bst1\b|\byx\b|\bvy\b|flytoget|ruter|\batb\b|skyss|kolumbus|\bsas\b|norwegian|widerøe|taxi|bompeng|easypark|parkering|parking"#), .transport),
        (Rx(#"hotel|scandic|thon|radisson|airbnb|hostel"#), .stay),
        (Rx(#"kino|cinema|billett|ticket|museum|bowling"#), .fun),
    ]
    static func category(of store: String?) -> Category? { store.flatMap { s in shops.first { $0.0.hits(s) }?.1 } }
}
