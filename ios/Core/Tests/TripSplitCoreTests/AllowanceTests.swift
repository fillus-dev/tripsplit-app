import XCTest
@testable import TripSplitCore

final class AllowanceTests: XCTestCase {
    func testOnlyAReadingThatAddsUpCounts() async {
        func read(_ text: String) async -> [ScannedReceipt] { await ScannedReceipt.read(texts: [text], hint: "NOK") { _ in nil } }
        let good = await read("KIWI\nMelk 20,00\nBrod 30,00\nTotalt 50,00"), bad = await read("KIWI\nMelk 20,00\nTotalt 50,00")
        XCTAssertEqual(good.map(\.check), [false])
        XCTAssertEqual(bad.map(\.check), [true])
        XCTAssertTrue(ScanAllowance.costs(good))
        XCTAssertFalse(ScanAllowance.costs(bad))
        XCTAssertTrue(ScanAllowance.costs(bad + good))
        XCTAssertFalse(ScanAllowance.costs([]))
    }
    func testFreeReadingsComeBackNextMonth() {
        let december = BillDraft.stamp.date(from: "2026-12-30T12:00")!, january = BillDraft.stamp.date(from: "2027-01-01T00:01")!
        var a = ScanAllowance()
        XCTAssertEqual(a.left(now: december), ScanAllowance.free)
        for _ in 0..<ScanAllowance.free { a.use(now: december) }
        XCTAssertEqual(a.left(now: december), 0)
        XCTAssertEqual(a.left(now: january), ScanAllowance.free)
        a.use(now: january)
        XCTAssertEqual(a.left(now: january), ScanAllowance.free - 1)
    }
}
