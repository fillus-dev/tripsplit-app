import Foundation

/// What a notification says, before the phone puts it into words. `amounts` has one for everyone who gets it.
public struct GroupNote: Codable, Equatable, Sendable {
    public enum Kind: String, Codable, CaseIterable, Sendable { case bill, edit, payment, remind }
    public var kind: Kind
    public var group: String
    public var by: String
    public var title: String
    public var amounts: [Int: Int]
    public var currency: String
}

/// What this phone knows about one shared group, besides its bills. Whoever has the secret has the group.
public struct RoomPass: Codable, Equatable, Sendable {
    public var secret: String
    /// Who I am in this group.
    public var me: Int
    public init(secret: String, me: Int) { self.secret = secret; self.me = me }
}
/// Where the passes are kept. On an iPhone that is the keychain.
public protocol RoomStore: Sendable {
    func passes() -> [RoomPass]
    func keep(_ pass: RoomPass, room: String)
    func forget(room: String)
}
