import Foundation
import Observation
import Security
import StoreKit
import TripSplitCore

/// A small secret or counter that survives deleting the app.
enum Keychain {
    private static func query(_ name: String) -> [CFString: Any] {
        [kSecClass: kSecClassGenericPassword, kSecAttrService: "FillSplit", kSecAttrAccount: name]
    }
    static func read(_ name: String) -> Data? {
        var q = query(name), out: AnyObject?
        q[kSecReturnData] = true
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? out as? Data : nil
    }
    static func write(_ name: String, _ data: Data?) {
        SecItemDelete(query(name) as CFDictionary)
        guard let data else { return }
        var q = query(name)
        q[kSecValueData] = data
        q[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        SecItemAdd(q as CFDictionary, nil)
    }
}

/// The monthly subscription, and the free readings for everyone else.
@MainActor @Observable final class Membership {
    static let monthly = "no.fillus.fillsplit.unlimited.monthly"
    private(set) var unlimited = false
    private(set) var allowance: ScanAllowance
    @ObservationIgnored private var listener: Task<Void, Never>?

    init() {
        allowance = Keychain.read("scans").flatMap { try? JSONDecoder().decode(ScanAllowance.self, from: $0) } ?? ScanAllowance()
        listener = Task { [weak self] in
            await self?.refresh()
            for await change in Transaction.updates {
                if case .verified(let bought) = change { await bought.finish() }
                await self?.refresh()
            }
        }
    }
    func refresh() async {
        var active = false
        for await owned in Transaction.currentEntitlements {
            if case .verified(let bought) = owned, bought.productID == Self.monthly, bought.revocationDate == nil { active = true }
        }
        unlimited = active
    }
    var mayScan: Bool { unlimited || allowance.left() > 0 }
    func countScan() {
        if unlimited { return }
        allowance.use()
        Keychain.write("scans", try? JSONEncoder().encode(allowance))
    }
}

enum Place: String, Hashable, Codable { case phone, server }
struct GroupRef: Hashable, Identifiable { let place: Place; let id: Int }

@MainActor @Observable final class AppModel {
    let membership = Membership()
    private(set) var phone: LocalBook?
    private(set) var server: ServerBook?
    private(set) var phoneTrips: [TripSummary] = []
    private(set) var serverTrips: [TripSummary] = []
    /// What the readings have learned from corrections.
    private(set) var memory = ReadingMemory()
    @ObservationIgnored private var memoryFile: URL?
    var problem: String?
    /// An invitation that waits for a login.
    var invite: String?

    init() {
        let demo = ProcessInfo.processInfo.environment["DEMO"] != nil
        let folder = demo ? FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                          : URL.applicationSupportDirectory.appendingPathComponent("Groups")
        do { phone = try LocalBook(folder: folder) }
        catch { problem = t("Your groups on this phone could not be read. Nothing has been deleted.", "อ่านกลุ่มในเครื่องนี้ไม่ได้ ข้อมูลยังไม่ถูกลบ", "Gruppene på denne telefonen kunne ikke leses. Ingenting er slettet.") }
        memoryFile = folder.appendingPathComponent("learned.json")
        if let data = memoryFile.flatMap({ try? Data(contentsOf: $0) }), let old = try? JSONDecoder().decode(ReadingMemory.self, from: data) { memory = old }
        if !demo, let text = UserDefaults.standard.string(forKey: "server"), let url = URL(string: text), let key = Keychain.read("login") {
            server = ServerBook(address: url, key: String(decoding: key, as: UTF8.self))
        }
    }

    func learn(from draft: BillDraft) {
        var m = memory
        m.learn(from: draft)
        if m != memory { keep(m) }
    }
    func forget() { keep(ReadingMemory()) }
    private func keep(_ m: ReadingMemory) {
        memory = m
        if let memoryFile { try? JSONEncoder().encode(m).write(to: memoryFile, options: .atomic) }
    }

    func book(_ place: Place) -> (any Book)? { place == .phone ? phone : server }

    func reload() async {
        do { if let phone { phoneTrips = try await phone.trips() } } catch { problem = words(error) }
        guard let server else { serverTrips = []; return }
        do { serverTrips = try await server.trips() }
        catch is CancellationError {}
        catch { problem = words(error) }
    }

    func use(_ book: ServerBook?) {
        server = book
        UserDefaults.standard.set(book?.address.absoluteString, forKey: "server")
        Keychain.write("login", book?.key.map { Data($0.utf8) })
        if book == nil { serverTrips = [] }
    }
    func logOut() async { try? await server?.logOut(); use(nil) }
}
