import Foundation

/// Groups that stay on this phone. People in them are just names.
public actor LocalBook: Book {
    struct File: Codable { var next = 1; var trips: [StoredGroup] = [] }

    private let folder: URL
    private var file: File
    /// The first person of every group is the owner of the phone, with this id.
    public static let owner = 1

    /// Throws when there is a file that cannot be read, so that it is never overwritten.
    public init(folder: URL) throws {
        self.folder = folder
        try FileManager.default.createDirectory(at: folder.appendingPathComponent("photos"), withIntermediateDirectories: true)
        let url = folder.appendingPathComponent("groups.json")
        file = FileManager.default.fileExists(atPath: url.path) ? try JSONDecoder().decode(File.self, from: Data(contentsOf: url)) : File(next: 2)
    }

    private func change<T>(_ edit: (inout File) throws -> T) throws -> T {
        var copy = file
        let result = try edit(&copy)
        try JSONEncoder().encode(copy).write(to: folder.appendingPathComponent("groups.json"), options: .atomic)
        file = copy
        return result
    }
    private func change<T>(_ trip: Int, _ edit: (inout StoredGroup, () -> Int) throws -> T) throws -> T {
        try change { f in
            guard let i = f.trips.firstIndex(where: { $0.trip.id == trip }) else { throw BookError("trip_not_found") }
            var next = f.next
            let result = try edit(&f.trips[i]) { next += 1; return next - 1 }
            f.next = next
            return result
        }
    }
    /// The whole group, to share it with friends.
    public func stored(_ trip: Int) throws -> StoredGroup {
        guard let s = file.trips.first(where: { $0.trip.id == trip }) else { throw BookError("trip_not_found") }
        return s
    }
    private func photoURL(_ id: Int) -> URL { folder.appendingPathComponent("photos/\(id).jpg") }
    private func removePhotos(_ ids: [Int]) { for id in ids { try? FileManager.default.removeItem(at: photoURL(id)) } }

    public func me(_ trip: Int) -> Int { Self.owner }
    public func trips() -> [TripSummary] { file.trips.reversed().map { $0.summary(me: Self.owner) } }
    public func detail(_ trip: Int) throws -> TripDetail { try stored(trip).detail }

    public func save(_ d: TripDraft, trip: Int?) throws -> Int {
        if let trip { try change(trip) { s, _ in s.edit(d) }; return trip }
        return try change { f in
            let id = f.next
            f.next += 1
            f.trips.append(StoredGroup(trip: Trip(id: id, name: d.name, emoji: d.emoji, currency: d.currency, kind: d.kind, createdBy: Self.owner)))
            return id
        }
    }
    public func deleteTrip(_ trip: Int) throws {
        let photos = try stored(trip).photos
        try change { $0.trips.removeAll { $0.trip.id == trip } }
        removePhotos(photos)
    }

    /// The first name in a group is that of the phone's owner.
    public func add(member name: String, trip: Int) throws {
        try change(trip) { s, new in s.members.append(Member(id: s.members.isEmpty ? Self.owner : new(), name: name, nickname: name)) }
    }
    public func removeMember(_ member: Int, trip: Int) throws { try change(trip) { s, _ in try s.remove(member: member, me: Self.owner) } }

    public func save(_ d: BillDraft, in detail: TripDetail) throws {
        var written: [Int] = []
        do {
            let gone = try change(detail.trip.id) { s, new in
                if let problem = d.problem(groupCurrency: s.trip.currency) { throw problem }
                for p in d.newPhotos {
                    let id = new()
                    try p.write(to: photoURL(id), options: .atomic)
                    written.append(id)
                }
                return try s.save(d, added: written, me: Self.owner, new: new).gone
            }
            removePhotos(gone)
        } catch { removePhotos(written); throw error }
    }
    public func deleteBill(_ bill: Int, trip: Int) throws { removePhotos(try change(trip) { s, _ in s.remove(bill: bill) }) }
    public func pay(_ t: Transfer, trip: Int) throws { try change(trip) { s, new in s.pay(t, me: Self.owner, new: new) } }
    public func deletePayment(_ payment: Int, trip: Int) throws { try change(trip) { s, _ in s.payments.removeAll { $0.id == payment } } }
    public func save(_ item: ShoppingItem, trip: Int) throws { try change(trip) { s, new in s.save(item, me: Self.owner, new: new) } }
    public func tick(_ item: Int, done: Bool, trip: Int) throws { try change(trip) { s, _ in s.tick(item, done: done) } }
    public func deleteShopping(_ item: Int, trip: Int) throws { try change(trip) { s, _ in s.shopping.removeAll { $0.id == item } } }
    public func save(_ plan: Plan, trip: Int) throws { try change(trip) { s, new in s.save(plan, me: Self.owner, new: new) } }
    public func deletePlan(_ plan: Int, trip: Int) throws { try change(trip) { s, _ in s.plans.removeAll { $0.id == plan } } }

    public func photo(_ id: Int, trip: Int) throws -> Data { try Data(contentsOf: photoURL(id)) }
    public func rate(from: String, to: String) async throws -> Double { try await Rates.rate(from: from, to: to) }
}
