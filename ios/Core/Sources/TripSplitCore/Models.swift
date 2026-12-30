import Foundation

// The names are those of the server's answers, turned from snake_case by the decoder.

public struct Member: Codable, Identifiable, Hashable, Sendable {
    public var id: Int
    public var name: String
    public var nickname: String?
    public var phone: String?
    public var color: String?
    public init(id: Int, name: String, nickname: String? = nil, phone: String? = nil, color: String? = nil) {
        self.id = id; self.name = name; self.nickname = nickname; self.phone = phone; self.color = color
    }
    public var shown: String {
        if let nickname, !nickname.isEmpty { return nickname }
        return name.split(separator: " ").first.map(String.init) ?? "?"
    }
}

public enum Kind: String, Codable, CaseIterable, Sendable {
    case trip, home, group
    public var emoji: String { switch self { case .trip: "✈️"; case .home: "🏠"; case .group: "👥" } }
}

public struct Trip: Codable, Identifiable, Hashable, Sendable {
    public var id: Int
    public var name: String
    public var emoji: String?
    public var currency: String
    public var kind: Kind?
    public var startDate: String?
    public var endDate: String?
    public var inviteCode: String?
    public var createdBy: Int?
    public var archived: Int?
    public init(id: Int, name: String, emoji: String?, currency: String, kind: Kind?, createdBy: Int? = nil) {
        self.id = id; self.name = name; self.emoji = emoji; self.currency = currency; self.kind = kind; self.createdBy = createdBy
    }
}

public struct TripSummary: Codable, Identifiable, Hashable, Sendable {
    public var id: Int
    public var name: String
    public var emoji: String?
    public var currency: String
    public var archived: Int?
    public var spent: Int
    public var myNet: Int
    public var unclaimed: Int?
    public var members: [Member]
}

public enum Category: String, Codable, CaseIterable, Sendable { case food, drink, shop, transport, stay, fun, home, other }
public enum SplitMode: String, Codable, CaseIterable, Sendable { case equal, items, shares, percent, exact }

/// How a bill is split: the people for `equal`, or a number for each person (weights, percent, or 1/100 for `exact`).
public enum Split: Codable, Hashable, Sendable {
    case people([Int])
    case numbers([Int: Double])
    public init(from decoder: Decoder) throws {
        let c = try decoder.singleValueContainer()
        if let ids = try? c.decode([Int].self) { self = .people(ids) } else { self = .numbers(try c.decode([Int: Double].self)) }
    }
    public func encode(to encoder: Encoder) throws {
        var c = encoder.singleValueContainer()
        switch self { case .people(let ids): try c.encode(ids); case .numbers(let map): try c.encode(map) }
    }
}

public struct BillItem: Codable, Identifiable, Hashable, Sendable {
    public var id: Int
    public var name: String
    public var price: Int
    public var shares: [Int]
    public var fixed: [Int: Int]?
    public init(id: Int = 0, name: String, price: Int, shares: [Int], fixed: [Int: Int]? = nil) {
        self.id = id; self.name = name; self.price = price; self.shares = shares; self.fixed = fixed
    }
}

public struct Bill: Codable, Identifiable, Hashable, Sendable {
    public var id: Int
    public var title: String
    public var place: String?
    public var category: String?
    public var paidBy: Int
    public var billAt: String
    public var total: Int
    public var note: String?
    public var createdBy: Int?
    public var splitMode: SplitMode?
    public var split: Split?
    public var items: [BillItem]
    public var payers: [Int: Int]
    public var shares: [Int: Int]
    public var photos: [Int]
    public var comments: Int?
    public var origCurrency: String?
    public var origTotal: Int?
    public var claimOpen: Int?
    public var isClaiming: Bool { claimOpen == 1 }
    public var kind: Category { Category(rawValue: category ?? "") ?? .other }
}

public struct Payment: Codable, Identifiable, Hashable, Sendable {
    public var id: Int
    public var fromUser: Int
    public var toUser: Int
    public var amount: Int
    public var createdBy: Int?
    public var createdAt: String?
}

public struct Transfer: Codable, Hashable, Sendable, Identifiable {
    public var from: Int
    public var to: Int
    public var amount: Int
    public var id: String { "\(from)-\(to)" }
    public init(from: Int, to: Int, amount: Int) { self.from = from; self.to = to; self.amount = amount }
}

public struct Plan: Codable, Identifiable, Hashable, Sendable {
    public var id: Int
    public var day: String
    public var time: String?
    public var title: String
    public var note: String?
    public var estCost: Int?
    public var createdBy: Int?
    public init(id: Int = 0, day: String, time: String? = nil, title: String = "", note: String? = nil, estCost: Int? = nil, createdBy: Int? = nil) {
        self.id = id; self.day = day; self.time = time; self.title = title; self.note = note; self.estCost = estCost; self.createdBy = createdBy
    }
}

public struct ShoppingItem: Codable, Identifiable, Hashable, Sendable {
    public var id: Int
    public var name: String
    public var qty: String?
    public var store: String?
    public var note: String?
    public var price: Int?
    public var done: Int
    public var createdBy: Int?
    public init(id: Int = 0, name: String = "", qty: String? = nil, store: String? = nil, note: String? = nil, price: Int? = nil, done: Int = 0, createdBy: Int? = nil) {
        self.id = id; self.name = name; self.qty = qty; self.store = store; self.note = note; self.price = price; self.done = done; self.createdBy = createdBy
    }
}

public struct Comment: Codable, Identifiable, Hashable, Sendable {
    public var id: Int
    public var userId: Int
    public var text: String
    public var createdAt: String?
}

public struct TripDetail: Codable, Sendable {
    public var trip: Trip
    public var members: [Member]
    public var bills: [Bill]
    public var payments: [Payment]
    public var plans: [Plan]
    public var shopping: [ShoppingItem]
    public var net: [Int: Int]
    public var spent: [Int: Int]
    public var transfers: [Transfer]
    public func member(_ id: Int) -> Member? { members.first { $0.id == id } }
    public func name(_ id: Int) -> String { member(id)?.shown ?? "?" }
}

public struct TripDraft: Codable, Hashable, Sendable {
    public var name: String
    public var emoji: String
    public var currency: String
    public var kind: Kind
    public init(name: String = "", emoji: String = "✈️", currency: String = "NOK", kind: Kind = .trip) {
        self.name = name; self.emoji = emoji; self.currency = currency; self.kind = kind
    }
}

public struct Account: Codable, Hashable, Sendable {
    public var id: Int
    public var name: String
    public var nickname: String?
    public var phone: String?
    public var pinPhone: String?
}
