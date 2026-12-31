import Foundation
import Security
import TripSplitCore

/// Small secrets that survive deleting the app. The part of the app that writes notifications reads them too.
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

/// The secrets of the shared groups. iCloud Keychain, which Apple cannot read, brings them to the person's other devices.
struct KeychainRooms: RoomStore {
    private var all: [CFString: Any] { [kSecClass: kSecClassGenericPassword, kSecAttrService: "FillSplit group", kSecAttrSynchronizable: true] }
    private func one(_ room: String) -> [CFString: Any] { all.merging([kSecAttrAccount: room]) { $1 } }

    func passes() -> [RoomPass] {
        var q = all, out: AnyObject?
        q[kSecReturnData] = true; q[kSecMatchLimit] = kSecMatchLimitAll
        guard SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess, let found = out as? [Data] else { return [] }
        return found.compactMap { try? JSONDecoder().decode(RoomPass.self, from: $0) }
    }
    func pass(room: String) -> RoomPass? {
        var q = one(room), out: AnyObject?
        q[kSecReturnData] = true
        return SecItemCopyMatching(q as CFDictionary, &out) == errSecSuccess ? (out as? Data).flatMap { try? JSONDecoder().decode(RoomPass.self, from: $0) } : nil
    }
    func keep(_ pass: RoomPass, room: String) {
        forget(room: room)
        var q = one(room)
        q[kSecValueData] = try? JSONEncoder().encode(pass)
        q[kSecAttrAccessible] = kSecAttrAccessibleAfterFirstUnlock
        SecItemAdd(q as CFDictionary, nil)
    }
    func forget(room: String) { SecItemDelete(one(room) as CFDictionary) }
}
