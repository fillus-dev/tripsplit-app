#if canImport(Vision) && canImport(CoreText)
import CoreText
import ImageIO
import UniformTypeIdentifiers
import XCTest
@testable import TripSplitCore

/// Draws a receipt and reads it with Apple's text recognition.
final class VisionTests: XCTestCase {
    private func picture(_ rows: [(String, String)]) throws -> Data {
        let w = 900, h = 120 + rows.count * 70
        let c = try XCTUnwrap(CGContext(data: nil, width: w, height: h, bitsPerComponent: 8, bytesPerRow: 0, space: CGColorSpaceCreateDeviceRGB(), bitmapInfo: CGImageAlphaInfo.premultipliedLast.rawValue))
        c.setFillColor(CGColor(red: 1, green: 1, blue: 1, alpha: 1)); c.fill(CGRect(x: 0, y: 0, width: w, height: h))
        let font = CTFontCreateWithName("Helvetica" as CFString, 36, nil)
        func put(_ s: String, _ x: Double, _ y: Double, right: Bool = false) {
            let line = CTLineCreateWithAttributedString(NSAttributedString(string: s, attributes: [NSAttributedString.Key(kCTFontAttributeName as String): font]))
            c.textPosition = CGPoint(x: right ? x - CTLineGetTypographicBounds(line, nil, nil, nil) : x, y: y)
            CTLineDraw(line, c)
        }
        for (i, r) in rows.enumerated() { let y = Double(h - 90 - i * 70); put(r.0, 60, y); put(r.1, 840, y, right: true) }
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
    func testReadsAThaiReceipt() async throws {
        let photo = try picture([("ร้านอาหารริมน้ำ", ""), ("30/12/2026 12:05", ""), ("ข้าวผัด", "80.00"), ("ต้มยำกุ้ง", "150.00"), ("รวมทั้งสิ้น", "230.00")])
        print("THAI:", try await ReceiptReader.text(in: photo, hint: "THB"))
        let r = await ReceiptReader.read([photo], hint: "THB")
        XCTAssertEqual(r.first?.items.map(\.price), [8000, 15000]); XCTAssertEqual(r.first?.total, 23000)
    }
}
#endif
