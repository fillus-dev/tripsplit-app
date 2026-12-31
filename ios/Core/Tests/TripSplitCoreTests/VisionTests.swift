#if canImport(Vision) && canImport(CoreText)
import CoreText
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import TripSplitCore

/// Draws a receipt and reads it with Apple's text recognition.
final class VisionTests: XCTestCase {
    /// With a bend, the first line climbs that much (in radians) to the right and the last one is level.
    private func picture(_ rows: [(String, String)], bend: Double = 0) throws -> Data {
        let w = 900, top = Int(780 * tan(bend)), h = 120 + rows.count * 70 + top
        let c = try XCTUnwrap(CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
        let font = CTFontCreateWithName("Helvetica" as CFString, 36, nil)
        func put(_ s: String, _ x: Double, _ y: Double, _ slope: Double, right: Bool = false) {
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: s, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]))
            let from = right ? x - CTLineGetTypographicBounds(line, nil, nil, nil) : x
            c.saveGState(); defer { c.restoreGState() }
            c.translateBy(x: from, y: y + (from - 60) * tan(slope)); c.rotate(by: slope)
            c.textPosition = .zero
            CTLineDraw(line, c)
        }
        for (i, r) in rows.enumerated() { let y = Double(h - top - 90 - i * 70), slope = bend * Double(rows.count - 1 - i) / Double(max(rows.count - 1, 1))
            put(r.0, 60, y, slope); put(r.1, 840, y, slope, right: true)
        }
        let out = NSMutableData(), to = try XCTUnwrap(CGImageDestinationCreateWithData(out, UTType.png.identifier as CFString, 1, nil))
        CGImageDestinationAddImage(to, try XCTUnwrap(c.makeImage()), nil)
        XCTAssertTrue(CGImageDestinationFinalize(to))
        return out as Data
    }
    func testReadsANorwegianReceipt() async throws {
        let photo = try picture([("FJORD MAT", ""), ("28.12.2026 17:42", ""), ("MELK LETT", "21,90"), ("BRØD GROVT", "38,50"), ("OST HVIT", "49,80"), ("TOTALT", "110,20")])
        print("NORWEGIAN:", try await ReceiptReader.text(in: photo, hint: "NOK"))
        let r = await ReceiptReader.read([photo], hint: "NOK")
        XCTAssertEqual(r.first?.items.map(\.price), [2190, 3850, 4980])
        XCTAssertEqual(r.first?.total, 11020); XCTAssertEqual(r.first?.date, "2026-12-28"); XCTAssertEqual(r.first?.check, false)
    }
    func testReadsABentReceipt() async throws {
        let photo = try picture([("FJORD MAT", ""), ("Salgskvittering 1204 28.12.2026 16:30", ""), ("AGURK STK", "57.80"), ("   Antall: 2 stk 28.90 kr/stk", ""), ("PIZZA KYLLING", "100.50"), ("PIZZA OST", "89.90"),
                                 ("CASHEW 190G", "45.43"), ("   Rabatt: NOK 19.47 (30% av 64.90)", ""), ("JULEBRUS", "73.80"), ("   Antall: 2 stk 36.90 kr/stk", ""), ("BRØD 650G", "48.90"),
                                 ("TOMAT PERLE 175G", "29.90"), ("HANDLENETT", "15.00"), ("KJØTTDEIG", "66.40"), ("Totalt (11 Artikler)", "527.63")], bend: 0.11)
        print("BENT:", try await ReceiptReader.text(in: photo, hint: "NOK"))
        let r = await ReceiptReader.read([photo], hint: "NOK")
        XCTAssertEqual(r.first?.items.map(\.price), [5780, 10050, 8990, 4543, 7380, 4890, 2990, 1500, 6640])
        XCTAssertEqual(r.first?.items.map { String($0.name.prefix(3)) }, ["AGU", "PIZ", "PIZ", "CAS", "JUL", "BRØ", "TOM", "HAN", "KJØ"])
        XCTAssertEqual(r.first?.total, 52763); XCTAssertEqual(r.first?.check, false)
    }
    func testFindsTheItemsOnThePhotoAgain() async throws {
        let photo = try picture([("FJORD MAT", ""), ("28.12.2026 17:42", ""), ("MELK LETT", "21,90"), ("BRØD GROVT", "38,50"), ("OST HVIT", "49,80"), ("TOTALT", "130,20")])
        let read = await ReceiptReader.read([photo], hint: "NOK"), r = try XCTUnwrap(read.first)
        XCTAssertTrue(r.check)
        XCTAssertEqual(r.spots.count, 3)
        for (i, spot) in r.spots.enumerated() {   // drawn 70 apart in a picture of 540, from 230 down
            let s = try XCTUnwrap(spot)
            XCTAssertEqual((s.y + s.height / 2) * 540, Double(218 + i * 70), accuracy: 20)
            XCTAssertEqual(s.x * 900, 60, accuracy: 15); XCTAssertEqual((s.x + s.width) * 900, 840, accuracy: 15)
        }
    }
    func testReadsAThaiReceipt() async throws {
        let photo = try picture([("ร้านอาหารริมน้ำ", ""), ("30/12/2026 12:05", ""), ("ข้าวผัด", "80.00"), ("ต้มยำกุ้ง", "150.00"), ("รวมทั้งสิ้น", "230.00")])
        print("THAI:", try await ReceiptReader.text(in: photo, hint: "THB"))
        let r = await ReceiptReader.read([photo], hint: "THB")
        XCTAssertEqual(r.first?.items.map(\.price), [8000, 15000]); XCTAssertEqual(r.first?.total, 23000)
    }
}
#endif
