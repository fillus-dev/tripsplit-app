import Foundation
import TripSplitCore

/// The language of the app: the one chosen in Settings, or else the first language of the phone that the app has.
/// English, Thai and Norwegian are in the code. The others are in Languages, one file each.
enum Words {
    static let names = [("en", "English"), ("no", "Norsk"), ("sv", "Svenska"), ("da", "Dansk"), ("de", "Deutsch"), ("fr", "Français"),
                        ("es", "Español"), ("pt", "Português"), ("th", "ไทย"), ("ja", "日本語"), ("zh", "简体中文")]
    static let setting = "language"

    /// Nil follows the phone.
    static var chosen: String? = UserDefaults.standard.string(forKey: setting) ?? Keychain.read(setting).map({ String(decoding: $0, as: UTF8.self) }) {
        didSet {
            language = chosen ?? phone
            table = load(language)
            UserDefaults.standard.set(chosen, forKey: setting)
            Keychain.write(setting, chosen.map { Data($0.utf8) })  // notifications are written outside the app
        }
    }
    private(set) static var language = chosen ?? phone
    fileprivate static var table = load(language)

    private static var phone: String {
        for l in Locale.preferredLanguages {
            if l.hasPrefix("nb") || l.hasPrefix("nn") { return "no" }
            if l.hasPrefix("zh-Hant") { continue }  // other letters than the ones we have
            if let own = names.first(where: { l == $0.0 || l.hasPrefix($0.0 + "-") }) { return own.0 }
        }
        return "en"
    }
    private static func load(_ language: String) -> [String: String] {
        guard let url = Bundle.main.url(forResource: language, withExtension: "json"), let data = try? Data(contentsOf: url) else { return [:] }
        return (try? JSONDecoder().decode([String: String].self, from: data)) ?? [:]
    }
    static var locale: Locale {
        Locale(identifier: ["en": "en_GB", "no": "nb_NO", "pt": "pt_BR", "zh": "zh_Hans"][language] ?? language)
    }
}

/// An English text that remembers where its blanks are, so that it can be looked up: "%@ paid", "Step %lld of %lld".
struct Phrase: ExpressibleByStringInterpolation {
    var key = "", english = "", blanks: [String] = []
    init(stringLiteral value: String) { key = value; english = value }
    init(stringInterpolation parts: Parts) { self = parts.phrase }

    struct Parts: StringInterpolationProtocol {
        var phrase = Phrase(stringLiteral: "")
        init(literalCapacity: Int, interpolationCount: Int) {}
        mutating func appendLiteral(_ text: String) { phrase.key += text; phrase.english += text }
        mutating func appendInterpolation(_ number: Int) { fill("%lld", "\(number)") }
        mutating func appendInterpolation(_ text: String) { fill("%@", text) }
        private mutating func fill(_ blank: String, _ text: String) { phrase.key += blank; phrase.english += text; phrase.blanks.append(text) }
    }

    /// The translation with the blanks filled in, in the same order.
    func filled(_ translation: String) -> String {
        var rest = translation[...], out = ""
        for b in blanks {
            guard let spot = [rest.range(of: "%@"), rest.range(of: "%lld")].compactMap({ $0 }).min(by: { $0.lowerBound < $1.lowerBound }) else { return english }
            out += rest[..<spot.lowerBound] + b
            rest = rest[spot.upperBound...]
        }
        return out + rest
    }
}

func t(_ en: Phrase, _ th: String, _ no: String) -> String {
    switch Words.language {
    case "en": en.english
    case "th": th
    case "no": no
    default: Words.table[en.key].map(en.filled) ?? en.english
    }
}
