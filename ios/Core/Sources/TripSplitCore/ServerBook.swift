import Foundation
#if canImport(FoundationNetworking)
import FoundationNetworking
#endif

/// A TripSplit server. `key` is the login of this phone; the app keeps it in the keychain.
public struct ServerBook: Book {
    public let address: URL
    public let key: String?
    public init(address: URL, key: String?) { self.address = address; self.key = key }

    /// "trips.example.com", "http://192.168.1.5:4300", or an invitation link. Encrypted unless it says otherwise or is in the home network.
    public static func parse(_ text: String) -> (address: URL, invite: String?)? {
        var t = text.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !t.isEmpty, !t.contains(" ") else { return nil }
        if !t.contains("://") { t = (isNear(t.split(whereSeparator: { ":/".contains($0) }).first.map(String.init) ?? "") ? "http://" : "https://") + t }
        guard let c = URLComponents(string: t), let host = c.host, !host.isEmpty, let scheme = c.scheme?.lowercased() else { return nil }
        guard scheme == "https" || (scheme == "http" && isNear(host)) else { return nil }
        var base = URLComponents()
        base.scheme = scheme; base.host = host; base.port = c.port
        let code = c.fragment.flatMap { Rx(#"^/join/([\w-]+)$"#).first($0)?[1] }
        return base.url.map { ($0, code) }
    }
    static func isNear(_ host: String) -> Bool {
        host == "localhost" || host.hasSuffix(".local") || Rx(#"^(127|10|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))(\.\d{1,3}){1,3}$"#).hits(host)
    }
    public func invitation(_ code: String) -> URL { URL(string: "\(address.absoluteString)/#/join/\(code)")! }

    // MARK: Requests

    private static let session: URLSession = {
        let c = URLSessionConfiguration.ephemeral
        c.httpShouldSetCookies = false; c.httpCookieAcceptPolicy = .never
        c.timeoutIntervalForRequest = 90
        return URLSession(configuration: c)
    }()
    private struct Failure: Decodable { var error: String?; var detail: String? }
    private struct ID: Decodable { var id: Int }

    private func send(_ method: String, _ path: String, _ body: [String: Any]? = nil) async throws -> (Data, HTTPURLResponse) {
        var r = URLRequest(url: URL(string: address.absoluteString + path)!)
        r.httpMethod = method
        if let key { r.setValue("ts_sid=\(key)", forHTTPHeaderField: "Cookie") }
        if method == "POST" || method == "PUT" || method == "PATCH" {
            r.setValue("application/json", forHTTPHeaderField: "Content-Type")
            r.httpBody = try JSONSerialization.data(withJSONObject: body ?? [:])
        }
        let answer: (Data, URLResponse)
        do { answer = try await Self.session.data(for: r) }
        catch let e as URLError where e.code == .cancelled { throw CancellationError() }
        catch is CancellationError { throw CancellationError() }
        catch { throw BookError("offline") }
        guard let http = answer.1 as? HTTPURLResponse else { throw BookError("offline") }
        guard (200..<300).contains(http.statusCode) else {
            let f = try? JSONDecoder().decode(Failure.self, from: answer.0)
            throw BookError(f?.error ?? "http_\(http.statusCode)", f?.detail)
        }
        return (answer.0, http)
    }
    private func get<T: Decodable>(_ path: String, as type: T.Type = T.self) async throws -> T { try Self.decode(try await send("GET", path).0) }
    private static func decode<T: Decodable>(_ data: Data) throws -> T {
        let d = JSONDecoder()
        d.keyDecodingStrategy = .convertFromSnakeCase
        do { return try d.decode(T.self, from: data) } catch { throw BookError("not_tripsplit") }
    }

    // MARK: Account

    /// Is there a TripSplit server at this address?
    public func check() async throws {
        struct Config: Decodable { var providers: [String]; var devLogin: Bool }
        let _: Config = try await get("/api/config")
    }
    /// The same server, logged in.
    private func entered(_ path: String, _ body: [String: Any]) async throws -> ServerBook {
        let (_, http) = try await send("POST", path, body)
        // Several cookies may be folded into one header.
        guard let set = http.value(forHTTPHeaderField: "Set-Cookie"), let key = Rx(#"(?:^|[\s,;])ts_sid=([0-9a-f]{20,})"#).first(set)?[1] else { throw BookError("not_tripsplit") }
        return ServerBook(address: address, key: key)
    }
    public func logIn(phone: String, pin: String) async throws -> ServerBook { try await entered("/api/login", ["phone": phone, "pin": pin]) }
    public func register(name: String, phone: String, pin: String, language: String) async throws -> ServerBook {
        try await entered("/api/register", ["name": name, "phone": phone, "pin": pin, "lang": language])
    }
    public func logOut() async throws { _ = try await send("POST", "/auth/logout") }
    public func account() async throws -> Account {
        struct Answer: Decodable { var user: Account? }
        guard let user = try await get("/api/me", as: Answer.self).user else { throw BookError("not_logged_in") }
        return user
    }
    /// Groups that disappear with the account, and groups that prevent deleting it.
    public func beforeDeleting() async throws -> (gone: [String], blocking: [String]) {
        struct Answer: Decodable { var solo: [String]; var money: [String] }
        let a: Answer = try await get("/api/me/delete")
        return (a.solo, a.money)
    }
    public func deleteAccount(pin: String) async throws { _ = try await send("POST", "/api/me/delete", ["pin": pin, "confirm": "DELETE"]) }

    // MARK: Sharing

    public struct Invite: Decodable, Sendable { public struct Name: Decodable, Sendable { public var name: String; public var emoji: String? }; public var trip: Name }
    public func invite(_ code: String) async throws -> Invite { try await get("/api/invite/\(code)") }
    public func join(_ code: String) async throws -> Int { try Self.decode(try await send("POST", "/api/invite/\(code)/join").0, as: ID.self).id }
    private static func decode<T: Decodable>(_ data: Data, as type: T.Type) throws -> T { try decode(data) }
    public func claim(_ item: Int, on: Bool) async throws { _ = try await send("POST", "/api/items/\(item)/claim", ["on": on]) }
    public func finishClaiming(_ bill: Int) async throws { _ = try await send("PATCH", "/api/bills/\(bill)/claim", ["open": false]) }
    public func comments(_ bill: Int) async throws -> [Comment] {
        struct Answer: Decodable { var comments: [Comment] }
        return try await get("/api/bills/\(bill)/comments", as: Answer.self).comments
    }
    public func comment(_ bill: Int, _ text: String) async throws { _ = try await send("POST", "/api/bills/\(bill)/comments", ["text": text]) }
    public func deleteComment(_ id: Int) async throws { _ = try await send("DELETE", "/api/comments/\(id)") }

    // MARK: Book

    public func me(_ trip: Int) async throws -> Int { try await account().id }
    public func trips() async throws -> [TripSummary] {
        struct Answer: Decodable { var trips: [TripSummary] }
        return try await get("/api/trips", as: Answer.self).trips
    }
    public func detail(_ trip: Int) async throws -> TripDetail { try await get("/api/trips/\(trip)") }
    public func save(_ d: TripDraft, trip: Int?) async throws -> Int {
        let body: [String: Any] = ["name": d.name, "emoji": d.emoji, "currency": d.currency, "kind": d.kind.rawValue]
        if let trip { _ = try await send("PATCH", "/api/trips/\(trip)", body); return trip }
        return try Self.decode(try await send("POST", "/api/trips", body).0, as: ID.self).id
    }
    public func deleteTrip(_ trip: Int) async throws { _ = try await send("DELETE", "/api/trips/\(trip)") }
    public func save(_ bill: BillDraft, in detail: TripDetail) async throws {
        if let problem = bill.problem(groupCurrency: detail.trip.currency) { throw problem }
        let body = bill.body(groupCurrency: detail.trip.currency)
        if let id = bill.id { _ = try await send("PUT", "/api/bills/\(id)", body) } else { _ = try await send("POST", "/api/trips/\(detail.trip.id)/bills", body) }
    }
    public func deleteBill(_ bill: Int, trip: Int) async throws { _ = try await send("DELETE", "/api/bills/\(bill)") }
    public func pay(_ t: Transfer, trip: Int) async throws {
        _ = try await send("POST", "/api/trips/\(trip)/payments", ["from_user": t.from, "to_user": t.to, "amount": Double(t.amount) / 100])
    }
    public func deletePayment(_ payment: Int, trip: Int) async throws { _ = try await send("DELETE", "/api/payments/\(payment)") }
    public func save(_ i: ShoppingItem, trip: Int) async throws {
        let body: [String: Any] = ["name": i.name, "qty": i.qty ?? "", "store": i.store ?? "", "note": i.note ?? "", "price": i.price.map { Double($0) / 100 } ?? "" as Any]
        if i.id > 0 { _ = try await send("PUT", "/api/shopping/\(i.id)", body) } else { _ = try await send("POST", "/api/trips/\(trip)/shopping", body) }
    }
    public func tick(_ item: Int, done: Bool, trip: Int) async throws { _ = try await send("PUT", "/api/shopping/\(item)", ["done": done]) }
    public func deleteShopping(_ item: Int, trip: Int) async throws { _ = try await send("DELETE", "/api/shopping/\(item)") }
    public func save(_ p: Plan, trip: Int) async throws {
        let body: [String: Any] = ["day": p.day, "time": p.time ?? "", "title": p.title, "note": p.note ?? "", "est_cost": Double(p.estCost ?? 0) / 100]
        if p.id > 0 { _ = try await send("PUT", "/api/plans/\(p.id)", body) } else { _ = try await send("POST", "/api/trips/\(trip)/plans", body) }
    }
    public func deletePlan(_ plan: Int, trip: Int) async throws { _ = try await send("DELETE", "/api/plans/\(plan)") }
    /// People have accounts here, and come in with the link.
    public func add(member name: String, trip: Int) async throws { throw BookError("not_allowed") }
    public func removeMember(_ member: Int, trip: Int) async throws { _ = try await send("DELETE", "/api/trips/\(trip)/members/\(member)") }
    public func photo(_ id: Int, trip: Int) async throws -> Data { try await send("GET", "/api/photos/\(id)").0 }
    public func rate(from: String, to: String) async throws -> Double {
        struct Answer: Decodable { var rate: Double }
        return try await get("/api/rate?from=\(from)&to=\(to)", as: Answer.self).rate
    }
}
