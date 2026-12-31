#if canImport(Vision)
import CoreImage
import Foundation
import ImageIO
import Vision
#if canImport(FoundationModels)
import FoundationModels
#endif

/// Reads receipts on the device: Apple's text recognition, then the rules, then Apple's language model where there is one.
/// Nothing is sent anywhere.
public enum ReceiptReader {
    /// Whether Apple's language model can help with the difficult ones: a newer phone, iOS 26 and Apple Intelligence turned on.
    public static var hasModel: Bool {
        #if canImport(FoundationModels)
        if #available(iOS 26, macOS 26, *) { return SystemLanguageModel.default.isAvailable }
        #endif
        return false
    }

    public static func read(_ photos: [Data], hint: String?) async -> [ScannedReceipt] {
        let first = await once(photos, hint: hint, clearer: false)
        guard first.isEmpty || first.contains(where: \.check) else { return first }
        // Something does not add up. Look once more with the shadows and the creases taken away, and keep that only when it is better.
        let second = await once(photos, hint: hint, clearer: true)
        func wrong(_ r: [ScannedReceipt]) -> Int { r.filter(\.check).count }
        return first.isEmpty || (second.count == first.count && wrong(second) < wrong(first)) ? second : first
    }
    private static func once(_ photos: [Data], hint: String?, clearer: Bool) async -> [ScannedReceipt] {
        var all: [ReceiptRow] = [], texts: [String] = []
        for (i, photo) in photos.enumerated() {
            let found = (try? await rows(in: photo, number: i + 1, hint: hint, clearer: clearer)) ?? []
            texts.append(found.map(\.text).joined(separator: "\n")); all += found
        }
        var read = await ScannedReceipt.read(texts: texts, hint: hint, model: guess)
        for i in read.indices { read[i].locate(all) }
        return read
    }

    /// The languages to look for, the likeliest first, as far as this device knows them.
    static func languages(hint: String?, known: [String]) -> [String] {
        let local = ["THB": "th", "JPY": "ja", "KRW": "ko", "CNY": "zh-Hans", "HKD": "zh-Hant", "NOK": "nb no", "SEK": "sv", "DKK": "da", "PLN": "pl",
                     "CZK": "cs", "TRY": "tr", "IDR": "id", "MYR": "ms", "ISK": "is", "EUR": "de fr es it pt", "BRL": "pt", "CHF": "de fr it"][hint ?? ""] ?? ""
        let wanted = local.split(separator: " ").map(String.init) + ["en"]
        return wanted.compactMap { w in known.first { $0 == w || $0.hasPrefix(w + "-") } }
    }

    static func text(in photo: Data, hint: String?) async throws -> String {
        try await rows(in: photo, number: 1, hint: hint, clearer: false).map(\.text).joined(separator: "\n")
    }
    /// The same picture, like a clean scan.
    private static func enhanced(_ image: CGImage) -> CGImage? {
        guard let filter = CIFilter(name: "CIDocumentEnhancer") else { return nil }
        filter.setValue(CIImage(cgImage: image), forKey: kCIInputImageKey)
        return filter.outputImage.flatMap { CIContext().createCGImage($0, from: CGRect(x: 0, y: 0, width: image.width, height: image.height)) }
    }
    private static func rows(in photo: Data, number: Int, hint: String?, clearer: Bool) async throws -> [ReceiptRow] {
        try await Task.detached(priority: .userInitiated) {
            guard let source = CGImageSourceCreateWithData(photo as CFData, nil),
                  let taken = CGImageSourceCreateImageAtIndex(source, 0, nil), let image = clearer ? enhanced(taken) : taken else { return [] }
            let info = CGImageSourceCopyPropertiesAtIndex(source, 0, nil) as? [CFString: Any]
            let turn = (info?[kCGImagePropertyOrientation] as? UInt32).flatMap(CGImagePropertyOrientation.init) ?? .up
            let request = VNRecognizeTextRequest()
            request.recognitionLevel = .accurate
            request.usesLanguageCorrection = false   // names and amounts exactly as printed
            request.recognitionLanguages = languages(hint: hint, known: (try? request.supportedRecognitionLanguages()) ?? ["en-US"])
            request.automaticallyDetectsLanguage = true
            try VNImageRequestHandler(cgImage: image, orientation: turn).perform([request])

            let sideways = [.left, .right, .leftMirrored, .rightMirrored].contains(turn)
            let w = Double(sideways ? image.height : image.width), h = Double(sideways ? image.width : image.height)
            let pieces = (request.results ?? []).compactMap { o -> ReceiptLayout.Piece? in
                let ways = o.topCandidates(4)
                guard let best = ways.first else { return nil }
                func at(_ p: CGPoint) -> (x: Double, y: Double) { (p.x * w, (1 - p.y) * h) }
                let a = at(o.topLeft), b = at(o.topRight), c = at(o.bottomRight), d = at(o.bottomLeft)
                var piece = ReceiptLayout.Piece(text: best.string, x: (a.x + b.x + c.x + d.x) / 4, y: (a.y + b.y + c.y + d.y) / 4,
                                           width: hypot(b.x - a.x, b.y - a.y), height: hypot(d.x - a.x, d.y - a.y), angle: atan2(b.y - a.y, b.x - a.x))
                let xs = [a.x, b.x, c.x, d.x], ys = [a.y, b.y, c.y, d.y]
                piece.spot = ReceiptSpot(photo: number, x: xs.min()! / w, y: ys.min()! / h, width: (xs.max()! - xs.min()!) / w, height: (ys.max()! - ys.min()!) / h)
                piece.others = ways.dropFirst().map(\.string); piece.faint = best.confidence < 0.5
                return piece
            }
            return ReceiptLayout.rows(pieces).compactMap { row in
                let spots = row.compactMap(\.spot)
                guard let one = spots.first else { return nil }
                return ReceiptRow(parts: row.map { .init(text: $0.text, others: $0.others, faint: $0.faint) }, spot: spots.reduce(one) { $0.with($1) })
            }
        }.value
    }

    private static func guess(_ text: String) async -> ScannedReceipt.Guess? {
        #if canImport(FoundationModels)
        if #available(iOS 26, macOS 26, *) { return await AppleModel.guess(text) }
        #endif
        return nil
    }
}

#if canImport(FoundationModels)
@available(iOS 26, macOS 26, *)
private enum AppleModel {
    @Generable struct Line {
        @Guide(description: "Exactly as printed, not translated") var name: String
        @Guide(description: "The amount charged for the whole line. Discounts, vouchers and gift cards are negative") var price: Double
    }
    @Generable struct Receipt {
        @Guide(description: "Every line that was bought. No subtotals, VAT, payments or change. Tax only when it is added on top") var lines: [Line]
        @Guide(description: "The amount paid, copied from the text. 0 when it is not there") var total: Double
    }
    static func guess(_ text: String) async -> ScannedReceipt.Guess? {
        guard SystemLanguageModel.default.isAvailable else { return nil }
        let session = LanguageModelSession(instructions: "You get the text of one receipt from a shop or a restaurant. List what was bought. Never calculate or invent an amount.")
        guard let r = try? await session.respond(to: text, generating: Receipt.self, options: GenerationOptions(sampling: .greedy)).content else { return nil }
        func minor(_ v: Double) -> Int { abs(v) < 1e9 ? Int((v * 100).rounded()) : 0 }
        return .init(items: r.lines.map { ReceiptLine(name: $0.name, price: minor($0.price)) }, total: r.total == 0 ? nil : minor(r.total))
    }
}
#endif
#endif
