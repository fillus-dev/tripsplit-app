import Foundation
import TripSplitCore

/// The language of the app: the one chosen in Settings, or else the first language of the phone that the app has.
/// English, Thai and Norwegian are in the code. The others are in Languages, one file each.
enum Words {
    static let names = [("en", "English"), ("no", "Norsk"), ("sv", "Svenska"), ("da", "Dansk"), ("de", "Deutsch"), ("fr", "Français"),
                        ("es", "Español"), ("pt", "Português"), ("th", "ไทย"), ("ja", "日本語"), ("zh", "简体中文")]
    static let setting = "language"

    /// Nil follows the phone.
    static var chosen: String? = UserDefaults.standard.string(forKey: setting) {
        didSet {
            language = chosen ?? phone
            table = load(language)
            UserDefaults.standard.set(chosen, forKey: setting)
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

func words(_ error: Error, currency: String = "") -> String {
    if let p = error as? BillDraft.Problem {
        switch p {
        case .noTotal: return t("Enter an amount first", "ใส่ยอดเงินก่อน", "Skriv inn et beløp først")
        case .noPeople: return t("Choose who shares the bill", "เลือกคนที่หารบิลนี้", "Velg hvem som deler regningen")
        case .itemWithoutPeople(let n): return t("Nobody shares “\(n)”", "“\(n)” ยังไม่มีคนหาร", "Ingen deler «\(n)»")
        case .fixedTooMuch(let n): return t("The fixed amounts of “\(n)” do not fit its price", "ยอดที่กำหนดของ “\(n)” ไม่ตรงกับราคา", "De faste beløpene for «\(n)» stemmer ikke med prisen")
        case .percent(let v): return t("The percentages add up to \(v.formatted()), not 100", "เปอร์เซ็นต์รวมได้ \(v.formatted()) ต้องได้ 100", "Prosentene blir \(v.formatted()), ikke 100")
        case .exact(let left), .payers(let left):
            let m = Money.text(abs(left), currency)
            return left > 0 ? t("\(m) is missing", "ยังขาดอีก \(m)", "\(m) mangler") : t("\(m) too much", "เกินมา \(m)", "\(m) for mye")
        case .noRate: return t("Enter the exchange rate", "ใส่อัตราแลกเปลี่ยน", "Skriv inn valutakursen")
        }
    }
    guard let b = error as? BookError else { return error.localizedDescription }
    switch b.code {
    case "offline": return t("No connection to the server", "ต่อเซิร์ฟเวอร์ไม่ได้", "Ingen kontakt med serveren")
    case "not_tripsplit": return t("There is no TripSplit server at this address", "ที่อยู่นี้ไม่ใช่เซิร์ฟเวอร์ TripSplit", "Det er ingen TripSplit-server på denne adressen")
    case "bad_login": return t("Wrong phone number or PIN", "เบอร์หรือ PIN ไม่ถูกต้อง", "Feil telefonnummer eller PIN")
    case "not_logged_in": return t("Log in again", "กรุณาเข้าสู่ระบบใหม่", "Logg inn på nytt")
    case "member_has_bills": return t("This person is part of a bill or a payment", "คนนี้ยังอยู่ในบิลหรือรายการจ่ายเงิน", "Personen er med i en regning eller betaling")
    case "owner_cannot_leave": return t("You cannot remove yourself", "ลบตัวเองไม่ได้", "Du kan ikke fjerne deg selv")
    case "items_unclaimed": return t("Some items have not been picked yet", "ยังมีรายการที่ไม่มีใครเลือก", "Noen varer er ikke valgt ennå")
    case "rate_unavailable": return t("The exchange rate could not be fetched. Enter it yourself.", "ดึงอัตราแลกเปลี่ยนไม่ได้ ใส่เองได้เลย", "Fikk ikke hentet kursen. Skriv den inn selv.")
    default: return b.detail ?? t("That did not work (\(b.code))", "ทำไม่สำเร็จ (\(b.code))", "Det gikk ikke (\(b.code))")
    }
}

extension TripSplitCore.Category {
    var icon: String {
        switch self {
        case .food: "fork.knife"; case .drink: "wineglass"; case .shop: "bag"; case .transport: "car"
        case .stay: "bed.double"; case .fun: "ticket"; case .home: "house"; case .other: "square.grid.2x2"
        }
    }
    var word: String {
        switch self {
        case .food: t("Food", "อาหาร", "Mat"); case .drink: t("Drinks", "เครื่องดื่ม", "Drikke"); case .shop: t("Shopping", "ช้อปปิ้ง", "Handel")
        case .transport: t("Transport", "เดินทาง", "Transport"); case .stay: t("Stay", "ที่พัก", "Overnatting"); case .fun: t("Fun", "เที่ยวเล่น", "Moro")
        case .home: t("Home", "บ้าน", "Hjem"); case .other: t("Other", "อื่นๆ", "Annet")
        }
    }
}
extension SplitMode {
    var word: String {
        switch self {
        case .equal: t("Equally", "เท่ากัน", "Likt"); case .items: t("By item", "ตามรายการ", "Per vare"); case .shares: t("By shares", "ตามสัดส่วน", "Etter andeler")
        case .percent: t("By percent", "ตามเปอร์เซ็นต์", "Etter prosent"); case .exact: t("Exact amounts", "ระบุยอดเอง", "Nøyaktige beløp")
        }
    }
}
extension Kind {
    var word: String {
        switch self { case .trip: t("Trip", "ทริป", "Tur"); case .home: t("Home", "บ้าน", "Hjem"); case .group: t("Group", "กลุ่ม", "Gruppe") }
    }
}
