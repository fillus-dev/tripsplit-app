import Foundation

/// Where groups live: on this phone, encrypted at the relay for friends, or on a TripSplit server.
public protocol Book: Sendable {
    /// The person using the app, in this group.
    func me(_ trip: Int) async throws -> Int
    func trips() async throws -> [TripSummary]
    func detail(_ trip: Int) async throws -> TripDetail
    @discardableResult func save(_ draft: TripDraft, trip: Int?) async throws -> Int
    func deleteTrip(_ trip: Int) async throws
    func save(_ bill: BillDraft, in detail: TripDetail) async throws
    func deleteBill(_ bill: Int, trip: Int) async throws
    func pay(_ transfer: Transfer, trip: Int) async throws
    func deletePayment(_ payment: Int, trip: Int) async throws
    func save(_ item: ShoppingItem, trip: Int) async throws
    func tick(_ item: Int, done: Bool, trip: Int) async throws
    func deleteShopping(_ item: Int, trip: Int) async throws
    func save(_ plan: Plan, trip: Int) async throws
    func deletePlan(_ plan: Int, trip: Int) async throws
    func add(member name: String, trip: Int) async throws
    func removeMember(_ member: Int, trip: Int) async throws
    func photo(_ id: Int, trip: Int) async throws -> Data
    func rate(from: String, to: String) async throws -> Double
}

/// A problem with a code that the app can put into words.
public struct BookError: Error, Equatable, Sendable {
    public var code: String
    public var detail: String?
    public init(_ code: String, _ detail: String? = nil) { self.code = code; self.detail = detail }
}
