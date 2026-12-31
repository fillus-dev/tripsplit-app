import XCTest
@testable import TripSplitCore

private let root = URL(fileURLWithPath: #filePath).deletingLastPathComponent().appendingPathComponent("../../../..").standardizedFileURL
private func fixture<T: Decodable>(_ name: String) throws -> T {
    let d = JSONDecoder()
    d.keyDecodingStrategy = .convertFromSnakeCase
    return try d.decode(T.self, from: Data(contentsOf: root.appendingPathComponent("fixtures/\(name).json")))
}
private func minor(_ v: Double) -> Int { Int((v * 100).rounded()) }

final class CoreTests: XCTestCase {
    private func located(_ lines: [String], others: [Int: [String]] = [:], photo: Data = Data([1])) async throws -> ScannedReceipt {
        let read = await ScannedReceipt.read(texts: [lines.joined(separator: "\n")], hint: "NOK") { _ in nil }
        var r = try XCTUnwrap(read.first)
        r.locate(lines.enumerated().map { i, l in
            ReceiptRow(parts: l.components(separatedBy: "  ").enumerated().map { .init(text: $1, others: $0 > 0 ? others[i] ?? [] : []) }, spot: ReceiptSpot(photo: 1, x: 0, y: Double(i), width: 1, height: 1))
        })
        return r
    }
    private let europris = ["VAREHUSET", "VARE  MVA%  SUM", "SJOKOLADE M/ NØTT", "2 stk á 49,90 kr  15  99,80", "VASKEPULVER 8 KG  25  129,00", "SPRAY 750 ML SP  25  49,90", "SKYLLEMIDDEL  25  32,90", "BALSAM 300 ML G  25  49,90", "Å BETALE  381,50"]
    func testPointsAtTheLineThatIsProbablyWrong() async throws {
        let r = try await located(europris)   // 52,90 was read as 32,90
        XCTAssertEqual(r.items.map(\.price), [9980, 12900, 4990, 3290, 4990]); XCTAssertEqual(r.total, 38150)
        XCTAssertEqual(r.spots.map { $0?.y }, [2, 4, 5, 6, 7]); XCTAssertEqual(r.spots.first??.height, 2)
        XCTAssertEqual(r.unsure, [3]); XCTAssertTrue(r.check)

        let photo = Data([7])
        var d = BillDraft(r, photos: [photo], base: BillDraft(paidBy: 1, members: [1], currency: "NOK"), members: [1])
        XCTAssertEqual(d.mismatch, 38150); XCTAssertEqual(d.items.map(\.unsure), [false, false, false, true, false]); XCTAssertEqual(d.items[3].photo, photo)
        d.items[3].price = 5290
        XCTAssertNil(d.mismatch); XCTAssertEqual(d.sum, 38150)
        d.items[0].price = 100
        XCTAssertEqual(d.mismatch, 38150)
        d.total = 38150
        XCTAssertNil(d.mismatch)
    }
    func testTakesTheOtherReadingThatAddsUp() async throws {
        let r = try await located(europris, others: [6: ["32,00", "52,90"], 7: ["48,90"]])
        XCTAssertEqual(r.items.map(\.price), [9980, 12900, 4990, 5290, 4990]); XCTAssertEqual(r.unsure, [3])
        XCTAssertTrue(r.check)   // a person should still look, and it costs no reading
    }
    func testCorrectsADigitWhenTheVatTableGivesTheTotal() async throws {
        // The total and the payment were not read, and one price was read as 32,90.
        let lines = Array(europris.dropLast()) + ["78,26  11,74  99,80", "5  86,78  13,02  99,80", "25 225,36  56,34  281,70", "395,46  91,04  381,50"]
        let r = try await located(lines)
        XCTAssertEqual(r.total, 38150); XCTAssertEqual(r.items.map(\.price), [9980, 12900, 4990, 5290, 4990]); XCTAssertEqual(r.unsure, [3])
    }
    func testOneLineOfTheVatTableIsNotTheTotal() async throws {
        let shop = ["FJORD BUTIKK", "SÅPE 1L  129,00", "KLUT 3 PK  49,90", "SVAMP  32,90", "BØTTE  90,00"]
        for end in [["NVA%  Grunnlag  MVA  Total", "185,44  46,36  231,80", "74,12  321,80"],              // the total is only in the last line
                    ["Á AÉTALE  321,80", "KORT BETALING  321,80", "NVA%  Grunnlag  Total", "231,80"]] {   // a column with the name Total
            let r = try await located(shop + end)
            XCTAssertEqual(r.items[2].price, 5290); XCTAssertEqual(r.total, 32180); XCTAssertTrue(r.unsure.contains(2))
        }
    }
    func testDoesNotCorrectWithAnUnsureTotal() async throws {
        let r = try await located(Array(europris.dropLast()) + ["Å BETALE  381,50", "KORT  361,60"])
        XCTAssertEqual(r.items[3].price, 3290); XCTAssertTrue(r.unsure.contains(3))
        let twice = try await located(Array(europris.dropLast()) + ["Å BETALE  381,50", "KORT BETALING  381,50"])
        XCTAssertEqual(twice.items[3].price, 5290)
    }
    func testTakesTheTotalThatIsPrintedTwice() async throws {
        let r = try await located(["VAREHUSET", "MELK 1L  21,90", "BRØD  38,50", "TOTALT  80,40", "BANK  60,40", "MOTTATT  60,40"])
        XCTAssertEqual(r.total, 6040); XCTAssertEqual(r.items.count, 2)
    }
    func testReadsABrandLikeOnTheOtherLine() async throws {
        let lines = ["VAREHUSET", "EEVITAL SHAMPOO  49,90", "ELVITAL BALSAM  49,90", "TOTALT  99,80"]
        let marked = try await located(lines)
        XCTAssertEqual(marked.items[0].name, "EEVITAL SHAMPOO"); XCTAssertEqual(marked.unsure, [0, 1])
        var read = marked
        read.locate(lines.enumerated().map { i, l in
            ReceiptRow(parts: [.init(text: l, others: i == 1 ? ["ELVITAL SHAMPOO  49,90"] : [])], spot: ReceiptSpot(photo: 1, x: 0, y: Double(i), width: 1, height: 1))
        })
        XCTAssertEqual(read.items[0].name, "ELVITAL SHAMPOO"); XCTAssertEqual(read.unsure, [])
    }
    func testLearnsFromCorrections() async throws {
        let base = BillDraft(paidBy: 1, members: [1], currency: "NOK")
        func read(_ shop: String, _ names: [String]) -> BillDraft {
            BillDraft(ScannedReceipt(photos: [1], items: names.map { ReceiptLine(name: $0, price: 1000) }, total: nil, store: shop, check: true), photos: [], base: base, members: [1])
        }
        var memory = ReadingMemory()
        var first = read("FJ0RD MAT", ["GRILLSAUS M8Q 400G", "MELK 1L"])
        memory.learn(from: first)
        XCTAssertEqual(memory.count, 0)   // nothing was corrected
        first.items[0].name = "Grillsaus BBQ 400g"; first.title = "Fjord Mat"
        memory.learn(from: first)
        XCTAssertEqual(memory.count, 2)

        var next = read("FJ0RD MAT", ["GRILLSAUS M8O 400G", "GRILLSAUS M8Q 500G", "MELK 1L"])   // read a little differently this time
        memory.correct(&next)
        XCTAssertEqual(next.items.map(\.name), ["Grillsaus BBQ 400g", "GRILLSAUS M8Q 500G", "MELK 1L"]); XCTAssertEqual(next.title, "Fjord Mat")
        var other = read("ANOTHER SHOP", ["GRILLSAUS M8Q 400G"])
        memory.correct(&other)
        XCTAssertEqual(other.items[0].name, "GRILLSAUS M8Q 400G")

        next.title = "Dinner with Kim"
        memory.learn(from: next)
        var third = read("FJ0RD MAT", ["GRILLSAUS M8Q 400G"])
        memory.correct(&third)
        XCTAssertEqual(third.title, "Fjord Mat")   // the name of one bill is not the name of the shop
        third.items[0].name = "GRILLSAUS M8Q 400G"; third.title = "FJ0RD MAT"
        memory.learn(from: third)   // changed back
        let saved = try JSONDecoder().decode(ReadingMemory.self, from: JSONEncoder().encode(memory))
        XCTAssertEqual(saved, memory)
        var fourth = read("FJ0RD MAT", ["GRILLSAUS M8Q 400G"])
        saved.correct(&fourth)
        XCTAssertEqual(fourth.title, "FJ0RD MAT")
    }
    func testFindsTheSameItemTwice() async throws {
        let r = try await located(["KIOSK", "KAFFE  30,00", "BOLLE  25,00", "KAFFE  30,00", "TOTALT  85,00"])
        XCTAssertEqual(r.spots.map { $0?.y }, [1, 2, 3]); XCTAssertEqual(r.unsure, [])
    }
    func testKeepsANameWithoutAPrice() async throws {
        let shop = ["FJORD BUTIKK", "MELK LETT 1L  21,90", "BRØD GROVT  38,50", "OST HVIT 500G", "KAFFE  54,90", "EPLER  25,00", "TOTALT  230,10"]
        let one = try await located(shop + ["BANKKORT  230,10"])
        XCTAssertEqual(one.items.map(\.price), [2190, 3850, 8980, 5490, 2500]); XCTAssertEqual(one.items[2].name, "OST HVIT 500G")
        XCTAssertEqual(one.unsure, [2]); XCTAssertTrue(one.check); XCTAssertEqual(one.spots[2]?.y, 3)
        let unsure = try await located(shop)   // the total is printed once only
        XCTAssertEqual(unsure.items[2].price, 0); XCTAssertEqual(unsure.unsure, [2])
    }
    func testReadsLikeTheServer() throws {
        struct Case: Decodable {
            struct Line: Decodable { var name: String; var price: Double }
            struct Want: Decodable { var items: [Line]; var total: Double?; var currency, date, time, store: String?; var ok: Bool; var orphans: Int; var lost: [Lost]? }
            struct Lost: Decodable { var name: String; var at: Int }
            var name, hint, text: String; var want: Want
        }
        for c in try fixture("receipts") as [Case] {
            let r = ReceiptParser.parse(c.text, hint: c.hint)
            XCTAssertEqual(r.items, c.want.items.map { ReceiptLine(name: $0.name, price: minor($0.price)) }, c.name)
            XCTAssertEqual(r.total, c.want.total.map(minor), c.name)
            XCTAssertEqual([r.currency, r.date, r.time, r.store], [c.want.currency, c.want.date, c.want.time, c.want.store], c.name)
            XCTAssertEqual(r.ok, c.want.ok, c.name)
            XCTAssertEqual(r.orphans, c.want.orphans, c.name)
            XCTAssertEqual(r.lost, (c.want.lost ?? []).map { .init(name: $0.name, at: $0.at) }, c.name)
        }
        struct Several: Decodable { struct Want: Decodable { var photos: [Int]; var text: String }; var texts: [String]; var want: [Want] }
        for c in try fixture("groups") as [Several] {
            let got = ReceiptParser.group(c.texts, hint: "NOK")
            XCTAssertEqual(got.map(\.photos), c.want.map(\.photos))
            XCTAssertEqual(got.map(\.text), c.want.map(\.text))
        }
    }

    func testCountsLikeTheServer() throws {
        struct Case: Decodable {
            struct Item: Decodable { var price: Int; var shares: [Int]; var fixed: [Int: Int]? }
            struct Want: Decodable { var shares: [Int: Int]; var net: [Int: Int]; var transfers: [Transfer] }
            var members: [Int]; var total: Int; var mode: SplitMode; var split: Split?; var paidBy: Int; var items: [Item]; var want: Want
        }
        let cases: [Case] = try fixture("splits")
        XCTAssertEqual(cases.count, 200)
        for (i, c) in cases.enumerated() {
            let items = c.items.map { BillItem(name: "", price: $0.price, shares: $0.shares, fixed: $0.fixed) }
            let shares = SplitMath.shares(total: c.total, mode: c.mode, split: c.split, items: items, members: c.members)
            XCTAssertEqual(shares, c.want.shares, "\(i)")
            let net = SplitMath.balances(members: c.members, bills: [([c.paidBy: c.total], shares)], payments: []).net
            XCTAssertEqual(net, c.want.net, "\(i)")
            XCTAssertEqual(SplitMath.settle(net), c.want.transfers, "\(i)")
        }
    }

    func testMoney() {
        XCTAssertEqual(["129,90", "129.90", "1 299,50", "1,250.00", "1.250,00", "-10", "−10,5"].map(Money.parse), [12990, 12990, 129950, 125000, 125000, -1000, -1050])
        XCTAssertEqual(["", "abc", "1e5", "nan", "-", "99999999"].map(Money.parse), [nil, nil, nil, nil, nil, nil])
        let en = Locale(identifier: "en_US")
        XCTAssertEqual([Money.text(123450, "USD", locale: en), Money.text(-500, "NOK", locale: en), Money.plain(-1005, locale: en)], ["$1,234.50", "−5 kr", "-10.05"])
    }

    func testPutsATiltedReceiptBackIntoLines() {
        let rows = [("MILK", "21,90"), ("BREAD", "38,50"), ("TOTAL", "60,40")]
        for tilt in [-0.12, 0, 0.12] {
            var pieces: [ReceiptLayout.Piece] = []
            for (i, r) in rows.enumerated() {
                for (text, x) in [(r.0, 100.0), (r.1, 500.0)] {
                    let y = Double(i) * 40 + 50
                    pieces.append(.init(text: text, x: x * cos(tilt) - y * sin(tilt), y: x * sin(tilt) + y * cos(tilt), width: 90, height: 24, angle: tilt))
                }
            }
            XCTAssertEqual(ReceiptLayout.lines(pieces.shuffled()), "MILK  21,90\nBREAD  38,50\nTOTAL  60,40", "\(tilt)")
        }
    }

    /// Measured on a crumpled receipt in a hand: the lines climb 47 pixels to the right at the top, and none at the bottom.
    func testPutsABentReceiptBackIntoLines() {
        let left: [(String, Double, Double, Double, Double)] = [   // text, from x, y, to x, y
            ("Kvittering 120481 28.12.2026 16:30", 330, 380, 787, 330), ("CUCUMBER", 277, 450, 385, 441), ("Antall: 2 stk 28.90 kr/stk", 300, 477, 605, 440),
            ("PIZZA CHICKEN", 274, 500, 486, 478), ("PIZZA CHEESE", 274, 525, 430, 512), ("CASHEW 190G", 272, 551, 440, 537), ("Rabatt: NOK 19.47 (30% av 64.90)", 296, 577, 694, 540),
            ("MINTS 50G", 274, 600, 471, 583), ("Antall: 2 stk 26.90 kr/stk", 296, 628, 600, 597), ("CHRISTMAS SODA", 271, 651, 460, 637), ("Antall: 2 stk 36.90 kr/stk", 292, 677, 601, 654),
            ("PANT", 267, 704, 313, 700), ("Antall: 2 stk 3.00 kr/stk", 289, 729, 596, 709), ("COD 1/2", 266, 753, 484, 743), ("PRAWNS", 264, 778, 380, 773)]
        let right: [(String, Double, Double)] = [("57.80", 822, 400), ("100 50", 816, 443), ("89.90", 821, 468), ("45.43", 822, 494), ("53.80", 823, 550), ("73.80", 825, 608),
                                                 ("6.00", 834, 667), ("138.90", 821, 726), ("111.86", 822, 757)]
        let level: [(String, String, Double)] = [("TOWELS", "86.50", 850), ("ONIONS 700G", "29.50", 878), ("PEANUTS 275G", "35.90", 905), ("BREAD 650G", "48.90", 933), ("TOTALT (12 ARTIKLER)", "878.79", 975)]
        var pieces = left.map { t, x0, y0, x1, y1 in
            ReceiptLayout.Piece(text: t, x: (x0 + x1) / 2, y: (y0 + y1) / 2, width: hypot(x1 - x0, y1 - y0), height: 24, angle: atan2(y1 - y0, x1 - x0))
        }
        pieces += right.map { .init(text: $0, x: $1, y: $2, width: 70, height: 22, angle: -0.03) }
        for (name, price, y) in level {
            pieces.append(.init(text: name, x: 370, y: y, width: 215, height: 24)); pieces.append(.init(text: price, x: 835, y: y - 3, width: 70, height: 22))
        }
        let text = ReceiptLayout.lines(pieces.shuffled()), r = ReceiptParser.parse(text, hint: "NOK")
        XCTAssertEqual(r.items.map { "\($0.name) \($0.price)" }, ["CUCUMBER 5780", "PIZZA CHICKEN 10050", "PIZZA CHEESE 8990", "CASHEW 190G 4543", "MINTS 50G 5380", "CHRISTMAS SODA 7380", "PANT 600",
                       "COD 1/2 13890", "PRAWNS 11186", "TOWELS 8650", "ONIONS 700G 2950", "PEANUTS 275G 3590", "BREAD 650G 4890"], text)
        XCTAssertEqual(r.total, r.sum); XCTAssertEqual(r.orphans, 0)
    }

    func testAModelIsOnlyBelievedWhenItsAmountsArePrinted() async {
        let text = "KAFE\nKaffe 45,00\nBolle\n38,00\nVoucher 10,00\nTotalt 73,00"
        let good = ScannedReceipt.Guess(items: [.init(name: "Kaffe", price: 4500), .init(name: "Bolle", price: 3800), .init(name: "Voucher", price: -1000)], total: 7300)
        let a = await ScannedReceipt.read(texts: [text], hint: "NOK") { _ in good }
        XCTAssertEqual(a.first?.items, good.items)
        XCTAssertEqual(a.first?.check, false)
        let made = ScannedReceipt.Guess(items: [.init(name: "Kaffe", price: 4500), .init(name: "Cake", price: 2800)], total: 7300)
        let b = await ScannedReceipt.read(texts: [text], hint: "NOK") { _ in made }
        XCTAssertNotEqual(b.first?.items, made.items)
        XCTAssertEqual(b.first?.check, true)
    }

    func testSamePhotoTwiceIsOneReceipt() async {
        let text = "KAFE\n30.12.2026 12:00\nKaffe 45,00\nTotalt 45,00\nBANKKORT ****1234"
        let r = await ScannedReceipt.read(texts: [text, text], hint: "NOK") { _ in nil }
        XCTAssertEqual(r.count, 1)
        XCTAssertEqual(r.first?.photos, [1, 2])
        XCTAssertFalse(ReceiptParser.redact(text).contains("1234"))
    }

    func testAddresses() {
        XCTAssertEqual(ServerBook.parse("trips.example.com")?.address.absoluteString, "https://trips.example.com")
        XCTAssertEqual(ServerBook.parse("192.168.1.5:4300")?.address.absoluteString, "http://192.168.1.5:4300")
        let link = ServerBook.parse(" https://trips.example.com/#/join/aB-_9 ")
        XCTAssertEqual(link?.invite, "aB-_9")
        XCTAssertEqual(link?.address.absoluteString, "https://trips.example.com")
        for bad in ["", "two words", "http://trips.example.com", "http://192.168.1.5.example.com", "ftp://192.168.1.5"] { XCTAssertNil(ServerBook.parse(bad), bad) }
    }

    /// What a person does with a group, on the phone and on a real server.
    func tour(_ book: any Book, currency: String, people: (Int) async throws -> Void) async throws {
        let id = try await book.save(TripDraft(name: "Cabin", currency: currency), trip: nil)
        try await people(id)
        var d = try await book.detail(id)
        let ids = d.members.map(\.id)
        XCTAssertEqual(ids.count, 3)

        var bill = BillDraft(paidBy: ids[0], members: ids, currency: currency)
        bill.title = "Food"; bill.total = 10000; bill.newPhotos = [Data([0xFF, 0xD8, 1, 2, 3])]
        try await book.save(bill, in: d)
        d = try await book.detail(id)
        XCTAssertEqual(d.bills[0].shares.values.sorted(), [3333, 3333, 3334])
        let photo = try await book.photo(d.bills[0].photos[0], trip: id)
        XCTAssertEqual(photo, Data([0xFF, 0xD8, 1, 2, 3]))

        // Changed to items, with a discount, a fixed amount and two payers, in another currency.
        bill = BillDraft(d.bills[0], members: ids, currency: currency)
        XCTAssertEqual(bill.total, 10000); XCTAssertEqual(bill.items, []); XCTAssertEqual(bill.keptPhotos.count, 1)
        bill.mode = .items; bill.total = nil; bill.currency = currency == "EUR" ? "USD" : "EUR"; bill.rate = 11.5; bill.keptPhotos = []
        bill.items = [.init(name: "Fish", price: 3000, shares: [ids[0], ids[1]], fixed: [ids[1]: 500]), .init(name: "Off", price: -300, shares: ids)]
        bill.payers = [ids[0]: 2000, ids[2]: 600]
        XCTAssertEqual(bill.problem(groupCurrency: currency), .payers(left: 100))
        bill.payers[ids[2]] = 700
        try await book.save(bill, in: d)
        d = try await book.detail(id)
        XCTAssertEqual(d.bills.count, 1); XCTAssertEqual(d.bills[0].total, 31050); XCTAssertEqual(d.bills[0].photos, [])
        XCTAssertEqual(d.bills[0].origTotal, 2700)
        XCTAssertEqual(d.bills[0].payers, [ids[0]: 23000, ids[2]: 8050])
        XCTAssertEqual(d.bills[0].items[0].fixed, [ids[1]: 5750])
        XCTAssertEqual(d.bills[0].shares.values.reduce(0, +), 31050)
        // Opening and saving it again changes nothing.
        let before = d
        try await book.save(BillDraft(d.bills[0], members: ids, currency: currency), in: d)
        d = try await book.detail(id)
        XCTAssertEqual(d.net, before.net); XCTAssertEqual(d.bills[0].payers, before.bills[0].payers); XCTAssertEqual(d.bills[0].items.map(\.fixed), before.bills[0].items.map(\.fixed))

        for (mode, numbers) in [(SplitMode.percent, [ids[0]: 25.0, ids[1]: 75]), (.shares, [ids[0]: 1, ids[2]: 2]), (.exact, [ids[1]: 4000, ids[2]: 5999])] {
            var b = BillDraft(paidBy: ids[1], members: ids, currency: currency)
            b.title = mode.rawValue; b.total = 9999; b.mode = mode; b.numbers = numbers
            try await book.save(b, in: d)
            d = try await book.detail(id)
            let saved = try XCTUnwrap(d.bills.first { $0.title == mode.rawValue })
            XCTAssertEqual(saved.shares, b.shares(members: ids), mode.rawValue)
            let again = BillDraft(saved, members: ids, currency: currency)
            XCTAssertEqual(again.numbers, numbers); XCTAssertEqual(again.mode, mode)
        }

        while let t = d.transfers.first { try await book.pay(t, trip: id); d = try await book.detail(id) }
        XCTAssertEqual(Set(d.net.values), [0])
        try await book.deletePayment(d.payments[0].id, trip: id)

        try await book.save(ShoppingItem(name: "Milk", store: "Shop", price: 2190), trip: id)
        d = try await book.detail(id)
        try await book.tick(d.shopping[0].id, done: true, trip: id)
        try await book.save(Plan(day: "2026-12-31", time: "10:00", title: "Ski", estCost: 5000), trip: id)
        d = try await book.detail(id)
        XCTAssertEqual(d.shopping[0].done, 1); XCTAssertEqual(d.shopping[0].price, 2190); XCTAssertEqual(d.plans[0].estCost, 5000)
        do { try await book.removeMember(ids[1], trip: id); XCTFail("removed someone with bills") } catch { XCTAssertEqual(error as? BookError, BookError("member_has_bills")) }
        let all = try await book.trips()
        XCTAssertEqual(all.first { $0.id == id }?.spent, d.bills.reduce(0) { $0 + $1.total })
        try await book.deleteTrip(id)
        do { _ = try await book.detail(id); XCTFail("still there") } catch { XCTAssertEqual(error as? BookError, BookError("trip_not_found")) }
    }

    func testOnThePhone() async throws {
        let folder = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
        defer { try? FileManager.default.removeItem(at: folder) }
        let book = try LocalBook(folder: folder)
        try await tour(book, currency: "NOK") { id in for n in ["Me", "Ada", "Bo"] { try await book.add(member: n, trip: id) } }
        let kept = try await book.save(TripDraft(name: "Kept"), trip: nil)
        try await book.add(member: "Me", trip: kept)
        let names = try await LocalBook(folder: folder).trips().map(\.name)
        XCTAssertEqual(names, ["Kept"])
        // A file that cannot be read is left alone.
        let file = folder.appendingPathComponent("groups.json")
        try Data("{broken".utf8).write(to: file)
        XCTAssertThrowsError(try LocalBook(folder: folder))
        XCTAssertEqual(try Data(contentsOf: file), Data("{broken".utf8))
    }

    /// Needs a server of its own:  TS_SERVER=http://127.0.0.1:4300 swift test
    func testOnAServer() async throws {
        guard let text = ProcessInfo.processInfo.environment["TS_SERVER"], let address = ServerBook.parse(text)?.address else { throw XCTSkip("TS_SERVER is not set") }
        let door = ServerBook(address: address, key: nil)
        try await door.check()
        let run = Int.random(in: 1000...9999)
        func person(_ n: Int, _ name: String) async throws -> ServerBook { try await door.register(name: name, phone: "+47900\(run)\(n)", pin: "48291\(n)", language: "en") }
        let a = try await person(1, "Ada"), b = try await person(2, "Bo"), c = try await person(3, "Cy")
        try await tour(a, currency: "NOK") { id in
            let code = try await a.detail(id).trip.inviteCode!
            for p in [b, c] { _ = try await p.join(ServerBook.parse(a.invitation(code).absoluteString)!.invite!) }
        }

        // Everyone picks their own items.
        let id = try await a.save(TripDraft(name: "Dinner"), trip: nil)
        var d = try await a.detail(id)
        _ = try await b.join(d.trip.inviteCode!)
        d = try await a.detail(id)
        var bill = BillDraft(paidBy: d.members[0].id, members: d.members.map(\.id), currency: "NOK")
        bill.title = "Dinner"; bill.mode = .items; bill.claiming = true; bill.items = [.init(name: "Soup", price: 9000, shares: []), .init(name: "Tea", price: 3000, shares: [])]
        try await a.save(bill, in: d)
        d = try await b.detail(id)
        XCTAssertTrue(d.bills[0].isClaiming)
        try await b.claim(d.bills[0].items[0].id, on: true)
        do { try await b.finishClaiming(d.bills[0].id); XCTFail("finished too early") } catch { XCTAssertEqual((error as? BookError)?.code, "items_unclaimed") }
        try await a.claim(d.bills[0].items[1].id, on: true)
        try await a.finishClaiming(d.bills[0].id)
        d = try await b.detail(id)
        let bo = try await b.me(id)
        XCTAssertEqual(d.bills[0].shares[bo], 9000)
        try await b.comment(d.bills[0].id, "Thanks")
        let comments = try await a.comments(d.bills[0].id)
        XCTAssertEqual(comments.map(\.text), ["Thanks"])

        do { _ = try await door.logIn(phone: "+47900\(run)1", pin: "000001"); XCTFail("wrong PIN") } catch { XCTAssertEqual((error as? BookError)?.code, "bad_login") }
        let again = try await door.logIn(phone: "+47900\(run)1", pin: "482911")
        let blocking = try await again.beforeDeleting().blocking
        XCTAssertEqual(blocking, ["Dinner"])
        try await a.deleteTrip(id)
        try await again.deleteAccount(pin: "482911")
        do { _ = try await a.account(); XCTFail("account still there") } catch { XCTAssertEqual((error as? BookError)?.code, "not_logged_in") }
        try await b.logOut()
        do { _ = try await b.trips(); XCTFail("still logged in") } catch { XCTAssertEqual((error as? BookError)?.code, "not_logged_in") }
    }

    func testPriceInTwoPieces() {
        func piece(_ t: String, _ x: Double, _ width: Double, _ y: Double) -> ReceiptLayout.Piece { .init(text: t, x: x + width / 2, y: y, width: width, height: 20, angle: 0) }
        let text = ReceiptLayout.lines([
            piece("SHAMPOO 400 ML", 0, 300, 0), piece("25", 400, 25, 0), piece("49", 500, 28, 0), piece(",90", 524, 30, 2),
            piece("SOAP", 0, 100, 40), piece("25", 400, 25, 40), piece("129,00", 480, 80, 40),
            piece("BANK", 0, 100, 80), piece("1", 460, 10, 80), piece("178.90", 480, 80, 80),
        ])
        XCTAssertEqual(text, "SHAMPOO 400 ML  25  49,90\nSOAP  25  129,00\nBANK  1 178.90")
    }
}
