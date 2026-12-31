import Foundation
import Observation
import StoreKit
import TripSplitCore
import UIKit

/// The monthly subscription, and the free readings for everyone else.
@MainActor @Observable final class Membership {
    static let monthly = "no.fillus.fillsplit.unlimited.monthly"
    /// Unlimited for good. Not for sale in the app: it is given away with codes.
    static let lifetime = "no.fillus.fillsplit.unlimited.lifetime"
    private(set) var subscribed = false
    private(set) var forever = false
    var unlimited: Bool { subscribed || forever }
    /// The app came from TestFlight: whoever tries it out may read as much as they like.
    private(set) var tester = false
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
        // The name of the receipt says it too, also when the phone cannot ask Apple.
        #if !targetEnvironment(simulator)
        if Bundle.main.appStoreReceiptURL?.lastPathComponent == "sandboxReceipt" { tester = true }
        #endif
        var owned: Set<String> = []
        for await one in Transaction.currentEntitlements {
            if case .verified(let bought) = one, bought.revocationDate == nil { owned.insert(bought.productID) }
        }
        subscribed = owned.contains(Self.monthly)
        forever = owned.contains(Self.lifetime)
        if !tester, case .verified(let app)? = try? await AppTransaction.shared, app.environment == .sandbox { tester = true }
    }
    var mayScan: Bool { unlimited || tester || allowance.left() > 0 }
    func countScan() {
        if unlimited || tester { return }
        allowance.use()
        Keychain.write("scans", try? JSONEncoder().encode(allowance))
    }
}

/// On this phone, encrypted for friends, or on a server of your own.
enum Place: String, Hashable, Codable { case phone, shared, server }
struct GroupRef: Hashable, Identifiable { let place: Place; let id: Int }

@MainActor @Observable final class AppModel {
    let membership = Membership()
    private(set) var phone: LocalBook?
    private(set) var shared: SharedBook?
    private(set) var server: ServerBook?
    private(set) var phoneTrips: [TripSummary] = []
    private(set) var sharedTrips: [TripSummary] = []
    private(set) var serverTrips: [TripSummary] = []
    /// What the readings have learned from corrections.
    private(set) var memory = ReadingMemory()
    @ObservationIgnored private var memoryFile: URL?
    var problem: String?
    /// An invitation that waits for a login.
    var invite: String?
    /// The secret of a link that was opened, until somebody has joined or closed it.
    var joining: String?
    /// A group to open, after a tap on a notification.
    var opening: GroupRef?
    /// Goes up when a notification says that there is something new.
    private(set) var news = 0
    private(set) var notifications = Notifications()

    init() {
        let env = ProcessInfo.processInfo.environment, demo = env["DEMO"] != nil
        let folder = demo ? FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
                          : URL.applicationSupportDirectory.appendingPathComponent("Groups")
        do { phone = try LocalBook(folder: folder) }
        catch { problem = t("Your groups on this phone could not be read. Nothing has been deleted.", "อ่านกลุ่มในเครื่องนี้ไม่ได้ ข้อมูลยังไม่ถูกลบ", "Gruppene på denne telefonen kunne ikke leses. Ingenting er slettet.") }
        // Pictures and walks through the app use a relay of their own, and no keychain.
        if let relay = demo ? env["RELAY"].flatMap(URL.init(string:)) : URL(string: "https://split.fillus.no") {
            let store: any RoomStore = demo ? DemoRooms() : KeychainRooms()
            shared = try? SharedBook(relay: relay, folder: folder.appendingPathComponent("Shared"), store: store) { UIImage(data: $0)?.receiptPhoto(longest: 1500, quality: 0.6) ?? $0 }
        }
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

    func book(_ place: Place) -> (any Book)? { switch place { case .phone: phone; case .shared: shared; case .server: server } }

    func reload() async {
        do { if let phone { phoneTrips = try await phone.trips() } } catch { problem = words(error) }
        if let shared {
            await shared.findRooms()
            sharedTrips = await shared.trips()   // what this phone has, before the newest arrives
            await shared.refreshAll()
            sharedTrips = await shared.trips()
            if !sharedTrips.isEmpty { await notifications.start(asking: false) }
        }
        guard let server else { serverTrips = []; return }
        do { serverTrips = try await server.trips() }
        catch is CancellationError {}
        catch { problem = words(error) }
    }

    // MARK: Groups shared with friends

    /// Moves a group of this phone to friends. Gives its new place.
    func share(_ trip: Int) async throws -> GroupRef {
        guard let phone, let shared else { throw BookError("no_connection") }
        let id = try await shared.share(phone.stored(trip), me: LocalBook.owner) { try await phone.photo($0, trip: trip) }
        try await phone.deleteTrip(trip)
        Task { await joined() }   // may ask about notifications, and the group does not wait for the answer
        return GroupRef(place: .shared, id: id)
    }
    /// After the first shared group, the phone asks whether notifications are welcome.
    func joined() async {
        if let shared { sharedTrips = await shared.trips() }
        phoneTrips = await phone?.trips() ?? phoneTrips
        await notifications.start(asking: true)
    }
    /// Apple has given this phone an address for notifications, or the choices have changed.
    func register(token: String? = nil) async {
        if let token { notifications.token = token }
        await shared?.notify(notifications.device)
    }
    func arrived() { news += 1 }
    /// A link from a friend. False when it is something else.
    func open(_ url: URL) -> Bool {
        guard let secret = RoomKeys.secret(in: url.absoluteString) else { return false }
        Task {
            await shared?.findRooms()
            if let room = RoomKeys(secret: secret)?.room, let id = await shared?.trip(room: room) { opening = GroupRef(place: .shared, id: id) } else { joining = secret }
        }
        return true
    }
    func open(room: String) async {
        await shared?.findRooms()
        if let id = await shared?.trip(room: room) { opening = GroupRef(place: .shared, id: id) }
    }

    func use(_ book: ServerBook?) {
        server = book
        UserDefaults.standard.set(book?.address.absoluteString, forKey: "server")
        Keychain.write("login", book?.key.map { Data($0.utf8) })
        if book == nil { serverTrips = [] }
    }
    func logOut() async { try? await server?.logOut(); use(nil) }
}
