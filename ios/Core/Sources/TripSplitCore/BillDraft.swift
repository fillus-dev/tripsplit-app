import Foundation

/// A bill while it is being written. Amounts are in `currency`, which may differ from the currency of the group.
public struct BillDraft: Sendable, Equatable {
    public struct Item: Identifiable, Sendable, Equatable {
        public var id = UUID()
        public var name: String
        public var price: Int
        public var shares: [Int]
        public var fixed: [Int: Int]
        /// The name as it was read, before anyone changed it.
        public var read: String?
        /// Where it was read, to compare with the photo.
        public var photo: Data?
        public var spot: ReceiptSpot?
        /// Look at this one first.
        public var unsure = false
        public init(name: String = "", price: Int = 0, shares: [Int], fixed: [Int: Int] = [:]) {
            self.name = name; self.price = price; self.shares = shares; self.fixed = fixed
        }
        /// Only for people who still share the item.
        var usedFixed: [Int: Int]? { let f = fixed.filter { shares.contains($0.key) }; return f.isEmpty ? nil : f }
    }
    public enum Problem: Error, Equatable, Sendable {
        case noTotal, noPeople, itemWithoutPeople(String), fixedTooMuch(String), percent(Double), exact(left: Int), payers(left: Int), noRate
    }

    public var id: Int?
    public var title = ""
    public var place = ""
    public var category = Category.food
    public var paidBy: Int
    /// More than one person paid: who paid what.
    public var payers: [Int: Int] = [:]
    /// Local time as the server wants it: 2026-12-30T17:42
    public var at: String
    /// Nil follows the sum of the items.
    public var total: Int?
    public var items: [Item] = []
    public var mode = SplitMode.equal
    public var people: [Int]
    public var numbers: [Int: Double] = [:]
    /// Everyone picks their own items later.
    public var claiming = false
    public var currency: String
    public var rate: Double?
    public var note = ""
    public var newPhotos: [Data] = []
    public var keptPhotos: [Int] = []
    /// The reader was not sure about this receipt.
    public var check = false
    /// The shop as it was read.
    public var readStore: String?
    /// The total printed on the receipt.
    public var printedTotal: Int?
    /// The printed total, as long as the items do not add up to it and nobody has decided which one is right.
    public var mismatch: Int? { printedTotal.flatMap { total == nil && !items.isEmpty && $0 != itemSum ? $0 : nil } }

    public init(paidBy: Int, members: [Int], currency: String, at: Date = Date()) {
        self.paidBy = paidBy; people = members; self.currency = currency; self.at = Self.stamp.string(from: at)
    }

    public init(_ bill: Bill, members: [Int], currency: String) {
        self.init(paidBy: bill.paidBy, members: members, currency: currency)
        id = bill.id; title = bill.title; place = bill.place ?? ""; category = bill.kind; at = bill.billAt; note = bill.note ?? ""
        payers = bill.payers.count > 1 ? bill.payers : [:]
        keptPhotos = bill.photos
        claiming = bill.isClaiming
        mode = bill.splitMode ?? .items
        switch bill.split {
        case .people(let ids)?: people = ids
        case .numbers(let n)?: numbers = n
        case nil: break
        }
        // A bill without items is kept as one item with the bill's own name.
        if bill.items.count == 1, let only = bill.items.first, only.name == bill.title, only.fixed == nil, !claiming {
            if mode == .items { mode = .equal; people = only.shares }
            total = bill.total
        } else {
            items = bill.items.map { Item(name: $0.name, price: $0.price, shares: $0.shares, fixed: $0.fixed ?? [:]) }
            total = bill.total == itemSum ? nil : bill.total
        }
    }

    public init(_ read: ScannedReceipt, photos: [Data], base: BillDraft, members: [Int]) {
        self = base
        title = read.store ?? base.title
        readStore = read.store
        place = read.store ?? base.place
        category = read.category ?? base.category
        items = read.items.enumerated().map { i, line in
            var item = Item(name: line.name, price: line.price, shares: members)
            if read.spots.indices.contains(i), let spot = read.spots[i], photos.indices.contains(spot.photo - 1) { item.spot = spot; item.photo = photos[spot.photo - 1] }
            item.read = line.name
            item.unsure = read.unsure.contains(i)
            return item
        }
        if let date = read.date { at = "\(date)T\(read.time ?? String(base.at.suffix(5)))" }
        if let c = read.currency { currency = c }
        total = items.isEmpty ? read.total : nil
        printedTotal = items.isEmpty ? nil : read.total
        check = read.check
        let own = read.photos.compactMap { photos.indices.contains($0 - 1) ? photos[$0 - 1] : nil }
        newPhotos = own.isEmpty ? photos : own
    }

    public static let stamp: DateFormatter = {
        let f = DateFormatter()
        f.locale = Locale(identifier: "en_US_POSIX"); f.dateFormat = "yyyy-MM-dd'T'HH:mm"
        return f
    }()

    public var itemSum: Int { items.reduce(0) { $0 + $1.price } }
    public var sum: Int { total ?? itemSum }
    public var numberSum: Double { numbers.values.reduce(0, +) }
    public var split: Split? {
        switch mode { case .items: nil; case .equal: .people(people); default: .numbers(numbers.filter { $0.value > 0 }) }
    }
    public func billItems() -> [BillItem] {
        items.map { BillItem(name: $0.name, price: $0.price, shares: mode == .items && !claiming ? $0.shares : [], fixed: mode == .items && !claiming ? $0.usedFixed : nil) }
    }
    public func shares(members: [Int]) -> [Int: Int] {
        SplitMath.shares(total: sum, mode: mode, split: split, items: billItems(), claiming: claiming, members: members)
    }

    /// The same checks as the server.
    public func problem(groupCurrency: String) -> Problem? {
        if sum <= 0 || (mode == .items && items.isEmpty) { return .noTotal }
        if currency != groupCurrency && !((rate ?? 0) > 0) { return .noRate }
        switch mode {
        case .equal: if people.isEmpty { return .noPeople }
        case .shares: if numberSum <= 0 { return .noPeople }
        case .percent: if abs(numberSum - 100) > 0.01 { return .percent(numberSum) }
        case .exact: if Int(numberSum.rounded()) != sum { return .exact(left: sum - Int(numberSum.rounded())) }
        case .items where !claiming:
            for it in items {
                if it.shares.isEmpty { return .itemWithoutPeople(it.name) }
                guard let fixed = it.usedFixed else { continue }
                let used = fixed.values.reduce(0, +)
                if it.price <= 0 || fixed.values.contains(where: { $0 < 0 }) || used > it.price || (fixed.count == it.shares.count && used != it.price) { return .fixedTooMuch(it.name) }
            }
        case .items: break
        }
        if payers.count > 1 {
            let paid = payers.values.reduce(0, +)
            if paid != sum { return .payers(left: sum - paid) }
        }
        return nil
    }

    /// What the server wants, in whole units of the currency.
    func body(groupCurrency: String) -> [String: Any] {
        func major(_ v: Int) -> Double { Double(v) / 100 }
        func keyed<V>(_ map: [Int: V], _ f: (V) -> Double) -> [String: Double] { Dictionary(uniqueKeysWithValues: map.map { (String($0.key), f($0.value)) }) }
        var b: [String: Any] = [
            "title": title, "place": place, "category": category.rawValue, "paid_by": paidBy, "bill_at": at, "total": total.map(major) ?? "" as Any, "note": note,
            "split_mode": mode.rawValue, "claim_open": claiming && mode == .items, "currency": currency,
            "photos_keep": keptPhotos, "photos_new": newPhotos.map { "data:image/jpeg;base64,\($0.base64EncodedString())" },
            "items": billItems().map { it -> [String: Any] in
                var o: [String: Any] = ["name": it.name, "price": major(it.price), "shares": it.shares]
                if let f = it.fixed { o["fixed"] = keyed(f, major) }
                return o
            },
        ]
        if currency != groupCurrency, let rate { b["fx"] = rate }
        switch split {
        case .people(let ids)?: b["split"] = ids
        case .numbers(let n)?: b["split"] = keyed(n) { mode == .exact ? $0 / 100 : $0 }
        case nil: break
        }
        if payers.count > 1 { b["payers"] = keyed(payers, major) }
        return b
    }
}
