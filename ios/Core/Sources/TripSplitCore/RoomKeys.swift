#if canImport(CryptoKit)
import CryptoKit
import Foundation

/// Everything that a shared group needs comes from the 32 random bytes in its link: its name at the relay, the password for it, and the key.
/// The relay sees the first two and never the link, so it cannot open the group. The same as in relay/public/core.js.
public struct RoomKeys: Sendable {
    public let secret: String
    /// The name of the group at the relay.
    public let room: String
    let pass: String
    private let key: SymmetricKey

    public init?(secret: String) {
        var s = secret.replacingOccurrences(of: "-", with: "+").replacingOccurrences(of: "_", with: "/")
        s += String(repeating: "=", count: (4 - s.count % 4) % 4)
        guard let data = Data(base64Encoded: s), data.count == 32 else { return nil }
        func make(_ info: String, _ bytes: Int) -> SymmetricKey {
            HKDF<SHA256>.deriveKey(inputKeyMaterial: SymmetricKey(data: data), salt: Data(), info: Data("fillsplit \(info)".utf8), outputByteCount: bytes)
        }
        func hex(_ k: SymmetricKey) -> String { k.withUnsafeBytes { $0.map { String(format: "%02x", $0) }.joined() } }
        self.secret = secret
        room = hex(make("room", 16)); pass = hex(make("pass", 32)); key = make("key", 32)
    }
    public static func new() -> RoomKeys {
        let data = SymmetricKey(size: .bits256).withUnsafeBytes { Data($0) }
        return RoomKeys(secret: data.base64EncodedString().replacingOccurrences(of: "+", with: "-").replacingOccurrences(of: "/", with: "_").replacingOccurrences(of: "=", with: ""))!
    }
    /// The secret in an invitation link.
    public static func secret(in link: String) -> String? { Rx(#"#/t/([\w-]{43})$"#).first(link.trimmingCharacters(in: .whitespacesAndNewlines))?[1] }

    /// `label` says what it is, so that the relay cannot pass off one thing as another.
    func seal(_ data: Data, _ label: String, nonce: AES.GCM.Nonce = AES.GCM.Nonce()) throws -> String {
        try AES.GCM.seal(data, using: key, nonce: nonce, authenticating: Data(label.utf8)).combined!.base64EncodedString()
    }
    func open(_ text: String, _ label: String) throws -> Data {
        guard let data = Data(base64Encoded: text), let box = try? AES.GCM.SealedBox(combined: data), let plain = try? AES.GCM.open(box, using: key, authenticating: Data(label.utf8)) else { throw BookError("wrong_key") }
        return plain
    }
    public func note(_ sealed: String) -> GroupNote? { (try? open(sealed, "note")).flatMap { try? JSONDecoder().decode(GroupNote.self, from: $0) } }
}
#endif
