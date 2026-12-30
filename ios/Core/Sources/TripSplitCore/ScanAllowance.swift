import Foundation

/// How many receipts someone without a subscription may still have read this month.
public struct ScanAllowance: Codable, Equatable, Sendable {
    public static let free = 5
    var month = ""
    var used = 0
    public init() {}
    private static func month(_ now: Date) -> String { String(BillDraft.stamp.string(from: now).prefix(7)) }
    public func left(now: Date = Date()) -> Int { month == Self.month(now) ? max(0, Self.free - used) : Self.free }
    public mutating func use(now: Date = Date()) {
        let m = Self.month(now)
        if m != month { month = m; used = 0 }
        used += 1
    }
}
