import Foundation

/// Amounts are whole numbers of 1/100 of the currency, for every currency, as on the server.
public enum Money {
    public static let currencies = ["NOK", "EUR", "USD", "SEK", "DKK", "GBP", "JPY", "THB", "KRW", "CNY", "SGD", "HKD", "CHF",
                                    "PLN", "ISK", "CZK", "AUD", "IDR", "MYR", "PHP", "TRY", "BRL"]
    private static let symbols = ["NOK": "kr", "SEK": "kr", "DKK": "kr", "ISK": "kr", "EUR": "€", "USD": "$", "GBP": "£",
                                  "JPY": "¥", "CNY": "¥", "THB": "฿", "KRW": "₩", "BRL": "R$"]
    private static let behind: Set<String> = ["NOK", "SEK", "DKK", "ISK", "CHF", "PLN", "CZK"]

    public static func text(_ minor: Int, _ currency: String, locale: Locale = .current) -> String {
        let f = NumberFormatter()
        f.locale = locale
        f.numberStyle = .decimal
        f.minimumFractionDigits = minor % 100 == 0 ? 0 : 2
        f.maximumFractionDigits = 2
        let number = f.string(from: NSNumber(value: Double(abs(minor)) / 100)) ?? plain(abs(minor))
        let symbol = symbols[currency] ?? currency
        let sign = minor < 0 ? "−" : ""
        return behind.contains(currency) || symbols[currency] == nil ? "\(sign)\(number) \(symbol)" : "\(sign)\(symbol)\(number)"
    }

    /// "129,90", "129.90", "1 299,50", "1,250.00", "-10" → 1/100. Nil when it is not a number.
    public static func parse(_ text: String) -> Int? {
        guard let value = number(text), abs(value) < 10_000_000 else { return nil }
        return Int((value * 100).rounded())
    }

    public static func number(_ text: String) -> Double? {
        var t = text.filter { !$0.isWhitespace && $0 != "'" }.replacingOccurrences(of: "−", with: "-")
        if let comma = t.lastIndex(of: ","), let dot = t.lastIndex(of: ".") {
            t = comma > dot ? t.replacingOccurrences(of: ".", with: "").replacingOccurrences(of: ",", with: ".")
                            : t.replacingOccurrences(of: ",", with: "")
        } else {
            t = t.replacingOccurrences(of: ",", with: ".")
        }
        guard !t.isEmpty, t.allSatisfy({ "0123456789.-".contains($0) }), let d = Double(t), d.isFinite else { return nil }
        return d
    }

    /// For a text field: "129.90", with the decimal sign of the phone.
    public static func plain(_ minor: Int, locale: Locale = .current) -> String {
        let whole = abs(minor) / 100, rest = abs(minor) % 100
        let sign = minor < 0 ? "-" : ""
        return rest == 0 ? "\(sign)\(whole)" : "\(sign)\(whole)\(locale.decimalSeparator ?? ".")\(rest < 10 ? "0" : "")\(rest)"
    }
}
