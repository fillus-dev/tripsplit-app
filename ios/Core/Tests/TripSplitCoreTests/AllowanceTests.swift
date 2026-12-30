import XCTest
@testable import TripSplitCore

final class AllowanceTests: XCTestCase {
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
