#if canImport(CryptoKit)
import CryptoKit
import XCTest
@testable import TripSplitCore

private final class Passes: RoomStore, @unchecked Sendable {
    private var all: [String: RoomPass] = [:]
    private let lock = NSLock()
    func passes() -> [RoomPass] { lock.withLock { Array(all.values) } }
    func keep(_ pass: RoomPass, room: String) { lock.withLock { all[room] = pass } }
    func forget(room: String) { lock.withLock { all[room] = nil } }
}

final class SharedTests: XCTestCase {
    func testMakesTheSameKeysAsTheWebsite() throws {
        struct Case: Decodable { var secret, room, pass, label, iv, text, sealed: String }
        let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../..").standardizedFileURL
        let c = try JSONDecoder().decode(Case.self, from: Data(contentsOf: root.appendingPathComponent("fixtures/room.json")))
        let k = try XCTUnwrap(RoomKeys(secret: c.secret))
        XCTAssertEqual([k.room, k.pass], [c.room, c.pass])
        XCTAssertEqual(try k.seal(Data(c.text.utf8), c.label, nonce: AES.GCM.Nonce(data: Data(base64Encoded: c.iv)!)), c.sealed)
        XCTAssertEqual(try k.open(c.sealed, c.label), Data(c.text.utf8))
        XCTAssertThrowsError(try k.open(c.sealed, "note")) { XCTAssertEqual($0 as? BookError, BookError("wrong_key")) }
        XCTAssertEqual(RoomKeys.secret(in: " https://split.example/#/t/\(c.secret)\n"), c.secret)
        XCTAssertNil(RoomKeys.secret(in: "https://split.example/#/t/short"))
        XCTAssertEqual(RoomKeys(secret: RoomKeys.new().secret)?.secret.count, 43)
    }

    private func phone(_ relay: URL, _ passes: Passes = Passes()) throws -> SharedBook {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        addTeardownBlock { try? FileManager.default.removeItem(at: folder) }
        return try SharedBook(relay: relay, folder: folder, store: passes) { $0 }
    }

    /// Needs a relay:  node relay/dev.mjs 4400  and then  RELAY=http://127.0.0.1:4400 swift test
    func testThroughTheRelay() async throws {
        guard let relay = ProcessInfo.processInfo.environment["RELAY"].flatMap(URL.init) else { throw XCTSkip("RELAY is not set") }
        // Everything a person can do.
        let alone = try phone(relay)
        try await CoreTests().tour(alone, currency: "NOK") { id in for n in ["Ada", "Bo"] { try await alone.add(member: n, trip: id) } }

        // A group of one phone, with a photo, goes to a friend.
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let local = try LocalBook(folder: folder)
        let own = try await local.save(TripDraft(name: "Cabin"), trip: nil)
        for n in ["Kim", "Bo"] { try await local.add(member: n, trip: own) }
        let people = try await local.detail(own).members.map(\.id)
        var bill = BillDraft(paidBy: people[0], members: people, currency: "NOK")
        bill.title = "Taxi"; bill.total = 30000; bill.newPhotos = [Data([1, 2, 3])]
        try await local.save(bill, in: local.detail(own))
        let passes = Passes(), kim = try phone(relay, passes), bo = try phone(relay)
        let stored = try await local.stored(own)
        let id = try await kim.share(stored, me: 1) { try await local.photo($0, trip: own) }
        let link = try await kim.link(id).absoluteString
        let secret = try XCTUnwrap(RoomKeys.secret(in: link))
        let seen = try await bo.look(secret)
        XCTAssertEqual(seen.members.map(\.name), ["Kim", "Bo"]); XCTAssertEqual(seen.joined, [1])
        let same = try await bo.join(secret, member: seen.members[1].id, name: "")
        XCTAssertEqual(same, id)
        var d = try await bo.detail(id)
        XCTAssertEqual(d.net[seen.members[1].id], -15000)
        let photo = try await bo.photo(d.bills[0].photos[0], trip: id)
        XCTAssertEqual(photo, Data([1, 2, 3]))

        // Both change it, without having seen the change of the other.
        try await bo.save(ShoppingItem(name: "Milk"), trip: id)
        try await kim.save(ShoppingItem(name: "Bread"), trip: id)
        async let a: Void = bo.save(ShoppingItem(name: "Tea"), trip: id)
        async let b: Void = kim.save(ShoppingItem(name: "Salt"), trip: id)
        _ = try await (a, b)
        try await bo.refresh(id)
        d = try await bo.detail(id)
        XCTAssertEqual(d.shopping.map(\.name).sorted(), ["Bread", "Milk", "Salt", "Tea"]); XCTAssertEqual(Set(d.shopping.map(\.id)).count, 4)
        let nothing = try await bo.refresh(id)
        XCTAssertFalse(nothing)
        do { try await kim.removeMember(seen.members[1].id, trip: id); XCTFail("removed someone who uses the group") } catch { XCTAssertEqual(error as? BookError, BookError("member_uses_group")) }

        // Another iPhone of the same person finds the group.
        let second = try phone(relay, passes)
        await second.refreshAll()
        let names = await second.trips().map(\.name)
        XCTAssertEqual(names, ["Cabin"])

        // A notification goes to the phones of the others, and the relay does not say no.
        await bo.notify(.init(id: String(repeating: "ab", count: 16), token: String(repeating: "cd", count: 32), sandbox: true, off: [.bill]))
        let sent = try await kim.remind(Transfer(from: seen.members[1].id, to: 1, amount: 15000), trip: id)
        XCTAssertEqual(sent, 1)
        await bo.notify(nil)
        let none = try await kim.remind(Transfer(from: seen.members[1].id, to: 1, amount: 15000), trip: id)
        XCTAssertEqual(none, 0)

        // A new link shuts out whoever only has the old one.
        let moved = try await kim.changeLink(id)
        XCTAssertNotEqual(moved, id)
        d = try await kim.detail(moved)
        let kept = try await kim.photo(d.bills[0].photos[0], trip: moved)
        XCTAssertEqual(kept, Data([1, 2, 3]))
        do { try await bo.refresh(id); XCTFail("still open") } catch { XCTAssertEqual(error as? BookError, BookError("room_gone")) }
        try await bo.leave(id)
        let left = await bo.trips()
        XCTAssertTrue(left.isEmpty)
        let newLink = try await kim.link(moved).absoluteString
        let new = try await bo.join(RoomKeys.secret(in: newLink)!, member: nil, name: "Bo again")
        d = try await bo.detail(new)
        XCTAssertEqual(d.members.count, 3)
        try await kim.deleteTrip(moved)
        do { try await bo.refresh(new); XCTFail("not deleted") } catch { XCTAssertEqual(error as? BookError, BookError("room_gone")) }
    }
}
#endif
