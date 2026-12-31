#if canImport(CryptoKit)
import Foundation

/// Groups that friends share through the relay. It only stores what this phone has encrypted.
/// A group is one encrypted text with a version. To change it, fetch the newest one, change that, and put it back if nobody was faster.
public actor SharedBook: Book {
    struct Cached: Codable { var version: Int; var group: StoredGroup }
    struct Room { var me: Int; let keys: RoomKeys; var cached: Cached? }
    /// Where notifications for this phone go.
    public struct Device: Codable, Equatable, Sendable {
        public var id: String
        public var token: String
        public var sandbox: Bool
        public var off: [GroupNote.Kind]
        public init(id: String, token: String, sandbox: Bool, off: [GroupNote.Kind]) { self.id = id; self.token = token; self.sandbox = sandbox; self.off = off }
    }

    private let relay: URL
    private let folder: URL
    private let store: any RoomStore
    private let shrink: @Sendable (Data) -> Data
    private var rooms: [Int: Room] = [:]
    private var device: Device?

    /// `shrink` makes a photo small enough to send.
    public init(relay: URL, folder: URL, store: any RoomStore, shrink: @escaping @Sendable (Data) -> Data) throws {
        self.relay = relay; self.folder = folder; self.store = store; self.shrink = shrink
        try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
    }

    // MARK: Which groups

    /// The number of a group in this app. It comes from the name of the group at the relay, so it is always the same.
    static func number(_ room: String) -> Int { Int(room.prefix(12), radix: 16)! }
    public func trip(room: String) -> Int? { rooms.first { $0.value.keys.room == room }?.key }

    private func file(_ room: String) -> URL { folder.appendingPathComponent("\(room).json") }
    private func photoFile(_ room: String, _ id: Int) -> URL { folder.appendingPathComponent("\(room)-\(id).jpg") }
    /// Also finds groups that another iPhone with the same Apple account has joined.
    public func findRooms() {
        var found: [Int: Room] = [:]
        for pass in store.passes() {
            guard let keys = RoomKeys(secret: pass.secret) else { continue }
            let id = Self.number(keys.room)
            found[id] = Room(me: pass.me, keys: keys, cached: rooms[id]?.cached ?? (try? Data(contentsOf: file(keys.room))).flatMap { try? JSONDecoder().decode(Cached.self, from: $0) })
        }
        // Somebody who is just joining is not in the store yet.
        for (id, r) in rooms where r.me == 0 { found[id] = r }
        let new = found.keys.filter { rooms[$0] == nil }
        rooms = found
        if device != nil { Task { for id in new { await register(id) } } }
    }
    private func room(_ trip: Int) throws -> Room {
        guard let r = rooms[trip] else { throw BookError("trip_not_found") }
        return r
    }
    private func keep(_ trip: Int, _ cached: Cached) {
        guard rooms[trip] != nil else { return }
        rooms[trip]!.cached = cached
        // Only a copy: without it the group is fetched again.
        try? JSONEncoder().encode(cached).write(to: file(rooms[trip]!.keys.room), options: .atomic)
    }
    private func forget(_ trip: Int) {
        guard let r = rooms.removeValue(forKey: trip) else { return }
        store.forget(room: r.keys.room)
        for f in (try? FileManager.default.contentsOfDirectory(at: folder, includingPropertiesForKeys: nil)) ?? [] where f.lastPathComponent.hasPrefix(r.keys.room) { try? FileManager.default.removeItem(at: f) }
    }

    // MARK: The relay

    private struct Failure: Decodable { var error: String? }
    private func call(_ keys: RoomKeys, _ method: String, _ path: String = "", _ body: Data? = nil) async throws -> (Data, HTTPURLResponse) {
        var r = URLRequest(url: URL(string: "\(relay.absoluteString)/api/room/\(keys.room)\(path)")!, cachePolicy: .reloadIgnoringLocalCacheData, timeoutInterval: 30)
        r.httpMethod = method; r.httpBody = body
        r.setValue("Bearer \(keys.pass)", forHTTPHeaderField: "Authorization")
        let answer: (Data, URLResponse)
        do { answer = try await URLSession.shared.data(for: r) }
        catch let e as URLError where e.code == .cancelled { throw CancellationError() }
        catch is CancellationError { throw CancellationError() }
        catch { throw BookError("no_connection") }
        guard let http = answer.1 as? HTTPURLResponse else { throw BookError("no_connection") }
        guard (200..<300).contains(http.statusCode) else { throw BookError((try? JSONDecoder().decode(Failure.self, from: answer.0))?.error ?? "http_\(http.statusCode)") }
        return (answer.0, http)
    }
    /// Nil when there is nothing newer.
    private func fetch(_ keys: RoomKeys, after version: Int = 0) async throws -> Cached? {
        let (data, http) = try await call(keys, "GET", version > 0 ? "?v=\(version)" : "")
        if http.statusCode == 204 { return nil }
        guard let v = http.value(forHTTPHeaderField: "X-Version").flatMap(Int.init) else { throw BookError("no_connection") }
        var group: StoredGroup
        do { group = try JSONDecoder().decode(StoredGroup.self, from: keys.open(String(decoding: data, as: UTF8.self), "group")) }
        catch let e as BookError { throw e } catch { throw BookError("newer_app") }
        group.trip.id = Self.number(keys.room)
        return Cached(version: v, group: group)
    }
    private func put(_ keys: RoomKeys, _ group: StoredGroup, over version: Int) async throws -> Cached {
        let sealed = try keys.seal(JSONEncoder().encode(group), "group")
        _ = try await call(keys, "PUT", "?v=\(version)", Data(sealed.utf8))
        return Cached(version: version + 1, group: group)
    }
    private func put(photo: Data, _ id: Int, _ keys: RoomKeys) async throws { _ = try await call(keys, "PUT", "/photo/\(id)", Data(keys.seal(photo, "photo \(id)").utf8)) }
    private func remove(photos: [Int], _ r: Room) async {
        for id in photos {
            _ = try? await call(r.keys, "DELETE", "/photo/\(id)")
            try? FileManager.default.removeItem(at: photoFile(r.keys.room, id))
        }
    }

    /// Looks for something newer. True when there was.
    @discardableResult public func refresh(_ trip: Int) async throws -> Bool {
        let r = try room(trip)
        guard let new = try await fetch(r.keys, after: r.cached?.version ?? 0), new.version > rooms[trip]?.cached?.version ?? 0 else { return false }
        keep(trip, new)
        return true
    }
    /// All of them, at the same time. Problems are shown when a group is opened.
    public func refreshAll() async {
        findRooms()
        await withTaskGroup(of: Void.self) { all in for id in rooms.keys { all.addTask { _ = try? await self.refresh(id) } } }
    }

    @discardableResult private func change<T>(_ trip: Int, _ edit: (inout StoredGroup, () -> Int) throws -> T) async throws -> T {
        for _ in 0..<6 {
            try await refresh(trip)
            let r = try room(trip)
            guard let now = r.cached else { throw BookError("trip_not_found") }
            var group = now.group, next = group.next ?? 1
            let result = try edit(&group) { next += 1; return next - 1 }
            group.next = next
            do { keep(trip, try await put(r.keys, group, over: now.version)) }
            catch let e as BookError where e.code == "changed" { continue }
            return result
        }
        throw BookError("changed")
    }

    // MARK: Sharing

    /// Puts a group of this phone at the relay. The phone's own copy is left alone.
    public func share(_ stored: StoredGroup, me: Int, photo: (Int) async throws -> Data) async throws -> Int {
        let keys = RoomKeys.new(), id = Self.number(keys.room)
        var group = stored
        group.trip.id = id; group.trip.inviteCode = nil; group.joined = [me]
        // Higher than every number in the group.
        let used = group.members.map(\.id) + group.bills.flatMap { [$0.id] + $0.items.map(\.id) } + group.payments.map(\.id) + group.plans.map(\.id) + group.shopping.map(\.id)
        group.next = max(group.next ?? 1, (used.max() ?? 0) + 1)
        let cached = try await put(keys, group, over: 0)
        do { for p in group.photos { try await put(photo: shrink(try await photo(p)), p, keys) } }
        catch { _ = try? await call(keys, "DELETE"); throw error }
        enter(keys, me: me, cached)
        return id
    }
    private func enter(_ keys: RoomKeys, me: Int, _ cached: Cached) {
        let id = Self.number(keys.room)
        store.keep(RoomPass(secret: keys.secret, me: me), room: keys.room)
        rooms[id] = Room(me: me, keys: keys, cached: nil)
        keep(id, cached)
        Task { await register(id) }
    }
    public func link(_ trip: Int) throws -> URL { URL(string: "\(relay.absoluteString)/#/t/\(try room(trip).keys.secret)")! }

    /// The group behind a link, before joining it.
    public func look(_ secret: String) async throws -> StoredGroup {
        guard let keys = RoomKeys(secret: secret), let c = try await fetch(keys) else { throw BookError("room_unknown") }
        return c.group
    }
    /// `member` is who I am, or nil for somebody new with this name.
    public func join(_ secret: String, member: Int?, name: String) async throws -> Int {
        guard let keys = RoomKeys(secret: secret), let c = try await fetch(keys) else { throw BookError("room_unknown") }
        let id = Self.number(keys.room), old = rooms[id]
        rooms[id] = Room(me: 0, keys: keys, cached: c)
        do {
            let me = try await change(id) { g, new in
                if let member, !g.members.contains(where: { $0.id == member }) { throw BookError("changed") }
                let me = member ?? new()
                if member == nil { g.members.append(Member(id: me, name: name, nickname: name)) }
                if g.joined?.contains(me) != true { g.joined = (g.joined ?? []) + [me] }
                return me
            }
            enter(keys, me: me, rooms[id]?.cached ?? c)
            return id
        } catch { rooms[id] = old; throw error }
    }
    /// The group stays for the others.
    public func leave(_ trip: Int) async throws {
        let r = try room(trip)
        do {
            if let device { _ = try await call(r.keys, "DELETE", "/device/\(device.id)") }
            try await change(trip) { g, _ in g.joined?.removeAll { $0 == r.me } }
        } catch let e as BookError where e.code == "no_connection" { throw e }
        catch is BookError {}   // it is gone already
        forget(trip)
    }
    /// For everyone.
    public func deleteTrip(_ trip: Int) async throws {
        let r = try room(trip)
        do { _ = try await call(r.keys, "DELETE") } catch let e as BookError where ["room_unknown", "room_gone", "wrong_pass"].contains(e.code) {}
        forget(trip)
    }
    /// A new link means a new key: everything is encrypted again at a new place, and the old one is emptied. Gives the new number of the group.
    public func changeLink(_ trip: Int) async throws -> Int {
        try await refresh(trip)
        let r = try room(trip)
        guard let group = r.cached?.group else { throw BookError("trip_not_found") }
        let id = try await share(group, me: r.me) { try await self.photo($0, trip: trip) }
        do { try await deleteTrip(trip) } catch { try? await deleteTrip(id); throw error }
        return id
    }

    // MARK: Notifications

    /// Nil turns them off everywhere.
    public func notify(_ new: Device?) async {
        let old = device
        device = new
        if new != nil { for id in rooms.keys { await register(id) } }
        else if let old { for r in rooms.values { _ = try? await call(r.keys, "DELETE", "/device/\(old.id)") } }
    }
    private func register(_ trip: Int) async {
        struct Push: Encodable { var type = "apns"; var token: String; var sandbox: Bool }
        struct Body: Encodable { var member: Int; var off: [GroupNote.Kind]; var push: Push }
        guard let device, let r = rooms[trip], r.me != 0, let body = try? JSONEncoder().encode(Body(member: r.me, off: device.off, push: Push(token: device.token, sandbox: device.sandbox))) else { return }
        _ = try? await call(r.keys, "PUT", "/device/\(device.id)", body)
    }
    /// Gives how many phones it went to. The relay sees the kind and the numbers of the people, but not the words.
    @discardableResult private func tell(_ trip: Int, _ kind: GroupNote.Kind, _ title: String, _ amounts: [Int: Int]) async throws -> Int {
        struct Body: Encodable { var kind: String; var to: [Int]; var body: String }
        struct Answer: Decodable { var sent: Int }
        let r = try room(trip), to = amounts.filter { $0.key != r.me && $0.value != 0 }
        guard let g = r.cached?.group, !to.isEmpty else { return 0 }
        let note = GroupNote(kind: kind, group: String(g.trip.name.prefix(80)), by: String((g.members.first { $0.id == r.me }?.shown ?? "?").prefix(40)), title: String(title.prefix(80)), amounts: to, currency: g.trip.currency)
        let body = Body(kind: kind == .edit ? "bill" : kind.rawValue, to: to.keys.sorted(), body: try r.keys.seal(JSONEncoder().encode(note), "note"))
        return try JSONDecoder().decode(Answer.self, from: try await call(r.keys, "POST", "/note", JSONEncoder().encode(body)).0).sent
    }
    /// Asks somebody to pay. Gives how many phones it went to.
    public func remind(_ t: Transfer, trip: Int) async throws -> Int { try await tell(trip, .remind, "", [t.from: t.amount]) }

    // MARK: Book

    public func me(_ trip: Int) throws -> Int { try room(trip).me }
    public func trips() -> [TripSummary] { rooms.values.compactMap { r in r.cached?.group.summary(me: r.me) }.sorted { ($0.name, $0.id) < ($1.name, $1.id) } }
    /// What this phone has. `refresh` gets what is new.
    public func detail(_ trip: Int) async throws -> TripDetail {
        if try room(trip).cached == nil { try await refresh(trip) }
        guard let g = try room(trip).cached?.group else { throw BookError("trip_not_found") }
        return g.detail
    }
    public func save(_ draft: TripDraft, trip: Int?) async throws -> Int {
        if let trip { try await change(trip) { g, _ in g.edit(draft) }; return trip }
        return try await create(draft, names: ["?"])
    }
    /// The first name is that of the person with this phone.
    public func create(_ draft: TripDraft, names: [String]) async throws -> Int {
        let people = names.enumerated().map { Member(id: $0 + 1, name: $1, nickname: $1) }
        return try await share(StoredGroup(trip: Trip(id: 0, name: draft.name, emoji: draft.emoji, currency: draft.currency, kind: draft.kind, createdBy: 1), members: people), me: 1) { _ in Data() }
    }
    public func add(member name: String, trip: Int) async throws { try await change(trip) { g, new in g.members.append(Member(id: new(), name: name, nickname: name)) } }
    public func removeMember(_ member: Int, trip: Int) async throws {
        let me = try room(trip).me
        try await change(trip) { g, _ in try g.remove(member: member, me: me) }
    }
    public func save(_ d: BillDraft, in detail: TripDetail) async throws {
        let trip = detail.trip.id, r = try room(trip)
        if let problem = d.problem(groupCurrency: detail.trip.currency) { throw problem }
        var added: [Int] = []
        do {
            for p in d.newPhotos {
                // Not from the group's own counter, because the photo is sent before the bill.
                let id = Int.random(in: 1 << 33 ..< 1 << 52)
                try await put(photo: shrink(p), id, r.keys)
                added.append(id)
            }
            let (bill, gone) = try await change(trip) { g, new in try g.save(d, added: added, me: r.me, new: new) }
            await remove(photos: gone, r)
            let shares = rooms[trip]?.cached?.group.detail.bills.first { $0.id == bill.id }?.shares ?? [:]
            _ = try? await tell(trip, d.id == nil ? .bill : .edit, bill.title, shares)   // the bill is saved, also when this fails
        } catch { await remove(photos: added, r); throw error }
    }
    public func deleteBill(_ bill: Int, trip: Int) async throws {
        let gone = try await change(trip) { g, _ in g.remove(bill: bill) }
        await remove(photos: gone, try room(trip))
    }
    public func pay(_ t: Transfer, trip: Int) async throws {
        let me = try room(trip).me
        try await change(trip) { g, new in g.pay(t, me: me, new: new) }
        _ = try? await tell(trip, .payment, "", [t.to: t.amount])
    }
    public func deletePayment(_ payment: Int, trip: Int) async throws { try await change(trip) { g, _ in g.payments.removeAll { $0.id == payment } } }
    public func save(_ item: ShoppingItem, trip: Int) async throws {
        let me = try room(trip).me
        try await change(trip) { g, new in g.save(item, me: me, new: new) }
    }
    public func tick(_ item: Int, done: Bool, trip: Int) async throws { try await change(trip) { g, _ in g.tick(item, done: done) } }
    public func deleteShopping(_ item: Int, trip: Int) async throws { try await change(trip) { g, _ in g.shopping.removeAll { $0.id == item } } }
    public func save(_ plan: Plan, trip: Int) async throws {
        let me = try room(trip).me
        try await change(trip) { g, new in g.save(plan, me: me, new: new) }
    }
    public func deletePlan(_ plan: Int, trip: Int) async throws { try await change(trip) { g, _ in g.plans.removeAll { $0.id == plan } } }
    public func photo(_ id: Int, trip: Int) async throws -> Data {
        let r = try room(trip), file = photoFile(r.keys.room, id)
        if let data = try? Data(contentsOf: file) { return data }
        let data = try r.keys.open(String(decoding: try await call(r.keys, "GET", "/photo/\(id)").0, as: UTF8.self), "photo \(id)")
        try? data.write(to: file, options: .atomic)
        return data
    }
    public func rate(from: String, to: String) async throws -> Double { try await Rates.rate(from: from, to: to) }
}
#endif
