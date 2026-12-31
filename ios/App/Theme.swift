import CoreText
import SwiftUI
import TripSplitCore

/// The look of the TripSplit website: calm grey, white cards, one blue, green for money you get and red for money you owe.
enum Theme {
    static let bg = dyn(0xF3F5F7, 0x0E1116)
    static let card = dyn(0xFFFFFF, 0x181C23)
    static let ink = dyn(0x15181D, 0xEEF1F5)
    static let ink2 = dyn(0x555D68, 0xAEB5C0)
    static let ink3 = dyn(0x68717C, 0x8B93A0)
    static let line = dyn(0xE2E6EB, 0x2A303A)
    static let line2 = dyn(0xEDF0F3, 0x222730)
    static let brand = dyn(0x1F5EFF, 0x6B95FF)
    static let brandInk = dyn(0xFFFFFF, 0x0E1116)
    static let brandSoft = dyn(0xE4ECFF, 0x1C2742)
    static let get = dyn(0x138A4E, 0x4CC985)
    static let getSoft = dyn(0xDDF3E6, 0x15301F)
    static let owe = dyn(0xD2382B, 0xFF7A6E)
    static let oweSoft = dyn(0xFBE3E0, 0x3A1C19)
    static let warn = dyn(0x8A5E00, 0xF2C14E)
    static let warnSoft = dyn(0xFFF2CC, 0x3A2F12)

    static func dyn(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { $0.userInterfaceStyle == .dark ? hex(dark) : hex(light) })
    }
    static func hex(_ h: UInt32) -> UIColor {
        UIColor(red: CGFloat(h >> 16 & 0xFF) / 255, green: CGFloat(h >> 8 & 0xFF) / 255, blue: CGFloat(h & 0xFF) / 255, alpha: 1)
    }
    static func net(_ v: Int) -> Color { v > 0 ? get : v < 0 ? owe : ink }
}

extension TripSplitCore.Category {
    var color: Color {
        let h: UInt32 = switch self {
        case .food: 0xE0703A; case .drink: 0x8B5CF6; case .shop: 0x1F8FD6; case .transport: 0x0F9D7A
        case .stay: 0xC2417F; case .fun: 0xD99A00; case .home: 0x4F6BED; case .other: 0x6B7684
        }
        return Color(Theme.hex(h))
    }
}

extension Member {
    /// The colour from the server, or one that stays the same for this person.
    var tint: Color {
        if let c = color, c.count == 7, c.hasPrefix("#"), let h = UInt32(c.dropFirst(), radix: 16) { return Color(Theme.hex(h)) }
        let own: [UInt32] = [0x2E86AB, 0xD1495B, 0x4F7F6E, 0x8E6C8A, 0xC0652B, 0x3D5A80, 0x9A6B00, 0x6D597A]
        return Color(Theme.hex(own[abs(id - 1) % own.count]))
    }
}

extension Font {
    /// Anuphan Bold, the headline letters of the website. The Latin file comes first and the Thai file fills in.
    private static let anuphan: CTFontDescriptor? = {
        func load(_ name: String) -> CTFontDescriptor? {
            guard let url = Bundle.main.url(forResource: name, withExtension: "woff2"), let data = try? Data(contentsOf: url) else { return nil }
            return CTFontManagerCreateFontDescriptorFromData(data as CFData)
        }
        guard let latin = load("anuphan-latin-700-normal"), let thai = load("anuphan-thai-700-normal") else { return nil }
        return CTFontDescriptorCreateCopyWithAttributes(latin, [kCTFontCascadeListAttribute: [thai]] as CFDictionary)
    }()
    /// Grows with the text size chosen in Settings.
    static func display(_ size: CGFloat) -> Font {
        let s = min(UIFontMetrics.default.scaledValue(for: size), size * 1.6)
        guard let anuphan else { return .system(size: s, weight: .bold) }
        return Font(CTFontCreateWithFontDescriptor(anuphan, s, nil))
    }
}

// MARK: Buttons

struct Press: ButtonStyle {
    enum Kind { case main, soft, ghost, danger }
    var kind = Kind.main
    var wide = true
    var small = false
    @Environment(\.isEnabled) private var enabled
    func makeBody(configuration: Configuration) -> some View {
        let shape = RoundedRectangle(cornerRadius: small ? 12 : 14)
        configuration.label
            .font(small ? .subheadline.weight(.semibold) : .body.weight(.semibold))
            .multilineTextAlignment(.center)
            .foregroundStyle(kind == .main ? Theme.brandInk : kind == .danger ? Theme.owe : Theme.ink)
            .padding(.horizontal, small ? 14 : 16).padding(.vertical, small ? 8 : 12)
            .frame(maxWidth: wide ? .infinity : nil, minHeight: small ? 44 : 52)
            .background(kind == .main ? Theme.brand : kind == .soft ? Theme.line2 : .clear, in: shape)
            .overlay { if kind == .ghost || kind == .danger { shape.strokeBorder(kind == .danger ? Theme.oweSoft : Theme.line, lineWidth: 1.5) } }
            .contentShape(shape)
            .opacity(enabled ? 1 : 0.45)
            .scaleEffect(configuration.isPressed ? 0.97 : 1)
            .animation(.easeOut(duration: 0.12), value: configuration.isPressed)
    }
}
extension ButtonStyle where Self == Press {
    static var main: Press { Press() }
    static var soft: Press { Press(kind: .soft) }
    static var ghost: Press { Press(kind: .ghost) }
    static var danger: Press { Press(kind: .danger) }
}

/// Only text, in blue.
struct LinkButtonStyle: ButtonStyle {
    var color = Theme.brand
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.font(.subheadline.weight(.semibold)).foregroundStyle(color)
            .frame(minHeight: 44).contentShape(Rectangle()).opacity(configuration.isPressed ? 0.5 : 1)
    }
}
/// A row that darkens a little under the finger.
struct RowButtonStyle: ButtonStyle {
    func makeBody(configuration: Configuration) -> some View {
        configuration.label.contentShape(Rectangle()).background(configuration.isPressed ? Theme.line2 : .clear)
    }
}

struct RoundButton: View {
    let icon: String
    let label: String
    let action: () -> Void
    var body: some View {
        Button(action: action) {
            Image(systemName: icon).font(.system(size: 17, weight: .semibold)).foregroundStyle(Theme.ink)
                .frame(width: 44, height: 44).background(Theme.card, in: Circle()).cardShadow()
        }
        .buttonStyle(.plain).accessibilityLabel(label)
    }
}

// MARK: Pages

/// A whole screen with its own top bar instead of the system's.
struct Page<Left: View, Right: View, Content: View>: View {
    let title: String
    var sub: String?
    @ViewBuilder let left: Left
    @ViewBuilder let right: Right
    @ViewBuilder let content: Content
    var body: some View {
        VStack(spacing: 0) {
            HStack(spacing: 12) {
                left
                VStack(alignment: .leading, spacing: 0) {
                    Text(title).font(.display(24)).foregroundStyle(Theme.ink).lineLimit(1).minimumScaleFactor(0.7).accessibilityAddTraits(.isHeader)
                    if let sub { Text(sub).font(.subheadline).foregroundStyle(Theme.ink3) }
                }
                Spacer(minLength: 0)
                right
            }
            .padding(.horizontal, 16).padding(.top, 10).padding(.bottom, 12)
            .frame(maxWidth: 592)
            ScrollView {
                VStack(alignment: .leading, spacing: 12) { content }
                    .frame(maxWidth: 560, alignment: .leading)
                    .padding(.horizontal, 16).padding(.top, 2).padding(.bottom, 32)
                    .frame(maxWidth: .infinity)
            }
            .scrollDismissesKeyboard(.interactively)
        }
        .frame(maxWidth: .infinity)
        .foregroundStyle(Theme.ink)
        .background(Theme.bg.ignoresSafeArea())
    }
}

/// A sheet from below: grab handle, title, a round close button, and the main button at the bottom.
struct SheetPage<Content: View, Bottom: View>: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    @ViewBuilder let content: Content
    @ViewBuilder let bottom: Bottom
    var body: some View {
        VStack(spacing: 0) {
            Capsule().fill(Theme.line).frame(width: 44, height: 5).padding(.top, 10).accessibilityHidden(true)
            Page(title: title) {} right: {
                RoundButton(icon: "xmark", label: t("Close", "ปิด", "Lukk")) { dismiss() }
            } content: { content }
        }
        .background(Theme.bg.ignoresSafeArea())
        .safeAreaInset(edge: .bottom, spacing: 0) { BottomBar { bottom } }
        .presentationCornerRadius(26)
        .presentationBackground(Theme.bg)
        .presentationDragIndicator(.hidden)
    }
}
extension SheetPage where Bottom == EmptyView {
    init(title: String, @ViewBuilder content: () -> Content) { self.init(title: title, content: content) {} }
}

struct BottomBar<Content: View>: View {
    @ViewBuilder let content: Content
    var body: some View {
        if Content.self != EmptyView.self {
            VStack(spacing: 10) { content }.frame(maxWidth: 560).padding(.horizontal, 16).padding(.top, 12).padding(.bottom, 10)
                .frame(maxWidth: .infinity).background(Theme.bg.opacity(0.96).ignoresSafeArea())
        }
    }
}

// MARK: Pieces

extension View {
    func cardShadow() -> some View { shadow(color: Color(red: 0.08, green: 0.12, blue: 0.2).opacity(0.07), radius: 9, y: 4) }
    func card(_ padding: CGFloat = 0, radius: CGFloat = 18) -> some View {
        self.padding(padding).frame(maxWidth: .infinity, alignment: .leading)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: radius)).clipShape(RoundedRectangle(cornerRadius: radius)).cardShadow()
    }
    /// The frame of a text field.
    func input() -> some View {
        padding(.horizontal, 14).padding(.vertical, 10).frame(minHeight: 50)
            .background(Theme.card, in: RoundedRectangle(cornerRadius: 14))
            .overlay(RoundedRectangle(cornerRadius: 14).strokeBorder(Theme.line, lineWidth: 1.5))
    }
    /// Shows a short message over the page, until it is tapped or has been there long enough to read.
    func problem(_ text: Binding<String?>) -> some View { modifier(Toast(text: text)) }
}

private struct Toast: ViewModifier {
    @Binding var text: String?
    func body(content: Content) -> some View {
        content.overlay(alignment: .bottom) {
            if let text {
                Button { self.text = nil } label: {
                    Text(text).font(.subheadline.weight(.medium)).foregroundStyle(Theme.bg).multilineTextAlignment(.leading)
                        .padding(.horizontal, 18).padding(.vertical, 13).background(Theme.ink, in: RoundedRectangle(cornerRadius: 22))
                }
                .buttonStyle(.plain).padding(.horizontal, 20).padding(.bottom, 96)
                .transition(.move(edge: .bottom).combined(with: .opacity))
                .task(id: text) {
                    AccessibilityNotification.Announcement(text).post()
                    try? await Task.sleep(for: .seconds(max(3, Double(text.count) / 12)))
                    if !Task.isCancelled { self.text = nil }
                }
            }
        }
        .animation(.easeOut(duration: 0.2), value: text)
    }
}

struct Heading: View {
    let text: String
    var more: String?
    var body: some View {
        HStack(alignment: .firstTextBaseline) {
            Text(text).font(.display(18)).accessibilityAddTraits(.isHeader)
            Spacer()
            if let more { Text(more).font(.subheadline).foregroundStyle(Theme.ink3) }
        }
        .padding(.horizontal, 2).padding(.top, 14)
    }
}

/// The question at the top of a step.
struct Question: View {
    let text: String
    var sub: String?
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(text).font(.display(26)).fixedSize(horizontal: false, vertical: true).accessibilityAddTraits(.isHeader)
            if let sub { Text(sub).foregroundStyle(Theme.ink2).fixedSize(horizontal: false, vertical: true) }
        }.padding(.bottom, 6)
    }
}

/// White card with rows and thin lines between them.
struct Rows<Item: Identifiable, Row: View>: View {
    let items: [Item]
    @ViewBuilder let row: (Item) -> Row
    var body: some View {
        VStack(spacing: 0) {
            ForEach(Array(items.enumerated()), id: \.element.id) { i, item in
                if i > 0 { Theme.line2.frame(height: 1) }
                row(item)
            }
        }.card()
    }
}

/// One line of a list: a tile, two texts, and something at the end.
struct Line<Lead: View, End: View>: View {
    let title: String
    var sub: String?
    var strike = false
    @ViewBuilder let lead: Lead
    @ViewBuilder let end: End
    var body: some View {
        HStack(spacing: 14) {
            lead
            VStack(alignment: .leading, spacing: 2) {
                Text(title).font(.body.weight(.semibold)).strikethrough(strike).lineLimit(2)
                if let sub, !sub.isEmpty { Text(sub).font(.subheadline).foregroundStyle(Theme.ink2).lineLimit(2) }
            }
            .multilineTextAlignment(.leading)
            Spacer(minLength: 4)
            end
        }
        .foregroundStyle(Theme.ink)
        .padding(.horizontal, 16).padding(.vertical, 13).frame(minHeight: 60)
    }
}
struct Chevron: View {
    var body: some View { Image(systemName: "chevron.right").font(.footnote.weight(.bold)).foregroundStyle(Theme.ink3).accessibilityHidden(true) }
}
struct Amount: View {
    let text: String
    var color = Theme.ink
    var size: CGFloat = 17
    var body: some View { Text(text).font(.display(size)).monospacedDigit().foregroundStyle(color).lineLimit(1).minimumScaleFactor(0.6) }
}
/// "+120 kr" for money you get.
func signed(_ v: Int, _ currency: String) -> String { (v > 0 ? "+" : "") + Money.text(v, currency) }

struct Tile: View {
    let icon: String
    var color = Theme.ink2
    var size: CGFloat = 46
    var body: some View {
        Image(systemName: icon).font(.system(size: size * 0.42, weight: .semibold)).foregroundStyle(color)
            .frame(width: size, height: size).background(color.opacity(0.13), in: RoundedRectangle(cornerRadius: size * 0.3)).accessibilityHidden(true)
    }
}
/// Line icon for the usual kinds of group, or the emoji someone chose on the website.
struct GroupTile: View {
    let emoji: String?
    var body: some View {
        switch emoji {
        case "✈️": Tile(icon: "airplane", color: Theme.brand)
        case "🏠": Tile(icon: "house.fill", color: Theme.brand)
        case nil, "👥": Tile(icon: "person.2.fill", color: Theme.brand)
        case let e?: Text(e).font(.title2).frame(width: 46, height: 46).background(Theme.bg, in: RoundedRectangle(cornerRadius: 14)).accessibilityHidden(true)
        }
    }
}

struct Avatar: View {
    let member: Member?
    var size: CGFloat = 40
    var body: some View {
        Text(String((member?.shown ?? "?").prefix(1)).uppercased())
            .font(.system(size: size * 0.42, weight: .bold)).foregroundStyle(.white)
            .frame(width: size, height: size).background(member?.tint ?? Theme.ink3, in: Circle()).accessibilityHidden(true)
    }
}
struct Avatars: View {
    let members: [Member]
    var body: some View {
        HStack(spacing: -8) {
            ForEach(members.prefix(6)) { Avatar(member: $0, size: 30).overlay(Circle().stroke(Theme.card, lineWidth: 2)) }
        }
    }
}

/// The one thing to know: do you get money back, or do you owe?
struct StatusCard: View {
    let net: Int
    let currency: String
    let label: String
    var action: (title: String, run: () -> Void)?
    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            Text(label).font(.subheadline).foregroundStyle(Theme.ink2)
            Amount(text: net == 0 ? t("All settled", "เคลียร์แล้ว", "Alt oppgjort") : signed(net, currency), color: Theme.net(net), size: 40)
            Text(net > 0 ? t("Friends owe you", "เพื่อนต้องโอนให้คุณ", "Venner skylder deg") : net < 0 ? t("You owe friends", "คุณต้องโอนให้เพื่อน", "Du skylder venner")
                 : t("Nobody owes anybody", "ไม่มีใครติดใคร", "Ingen skylder noe")).font(.subheadline).foregroundStyle(Theme.ink2)
            if let action, net != 0 {
                Button(action: action.run) {
                    HStack(spacing: 6) { Text(action.title); Image(systemName: "chevron.right").font(.footnote.weight(.bold)) }
                        .font(.subheadline.weight(.semibold)).foregroundStyle(Theme.ink)
                        .padding(.horizontal, 16).frame(minHeight: 44).background(Theme.card, in: Capsule())
                }.buttonStyle(.plain).padding(.top, 8)
            }
        }
        .padding(22).frame(maxWidth: .infinity, alignment: .leading)
        .background(net > 0 ? Theme.getSoft : net < 0 ? Theme.oweSoft : Theme.card, in: RoundedRectangle(cornerRadius: 24))
    }
}

struct Note: View {
    let text: String
    var icon = "exclamationmark.triangle.fill"
    var info = false
    var body: some View {
        HStack(alignment: .top, spacing: 10) {
            Image(systemName: icon).font(.subheadline)
            Text(text).font(.subheadline).fixedSize(horizontal: false, vertical: true)
            Spacer(minLength: 0)
        }
        .foregroundStyle(info ? Theme.brand : Theme.warn).padding(14)
        .background(info ? Theme.brandSoft : Theme.warnSoft, in: RoundedRectangle(cornerRadius: 14))
    }
}
struct Empty: View {
    let icon: String
    let text: String
    var body: some View {
        VStack(spacing: 10) { Image(systemName: icon).font(.system(size: 34)); Text(text).multilineTextAlignment(.center) }
            .foregroundStyle(Theme.ink3).padding(.vertical, 36).padding(.horizontal, 20).frame(maxWidth: .infinity)
    }
}

/// A label above a field.
struct Labeled<Content: View>: View {
    let label: String
    @ViewBuilder let content: Content
    var body: some View {
        VStack(alignment: .leading, spacing: 6) {
            Text(label).font(.subheadline.weight(.medium)).foregroundStyle(Theme.ink2).padding(.leading, 2)
            content
        }.frame(maxWidth: .infinity, alignment: .leading)
    }
}

struct Chip<Lead: View>: View {
    let text: String
    let on: Bool
    let action: () -> Void
    @ViewBuilder let lead: Lead
    var body: some View {
        Button(action: action) {
            HStack(spacing: 8) { lead; Text(text).font(.subheadline.weight(.medium)).lineLimit(1) }
                .foregroundStyle(Theme.ink).padding(.leading, 5).padding(.trailing, 14).frame(minHeight: 44)
                .background(on ? Theme.brandSoft : Theme.card, in: Capsule())
                .overlay(Capsule().strokeBorder(on ? Theme.brand : Theme.line, lineWidth: 1.5)).contentShape(Capsule())
        }
        .buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
    }
}

struct Segments<Value: Hashable>: View {
    let options: [(Value, String)]
    @Binding var chosen: Value
    var body: some View {
        HStack(spacing: 4) {
            ForEach(options, id: \.0) { value, word in
                let on = value == chosen
                Button { chosen = value } label: {
                    Text(word).font(.subheadline.weight(.semibold)).lineLimit(1).minimumScaleFactor(0.7).foregroundStyle(on ? Theme.ink : Theme.ink2)
                        .padding(.horizontal, 6).frame(maxWidth: .infinity, minHeight: 40)
                        .background(on ? Theme.card : .clear, in: RoundedRectangle(cornerRadius: 10)).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityAddTraits(on ? .isSelected : [])
            }
        }.padding(4).background(Theme.line2, in: RoundedRectangle(cornerRadius: 14))
    }
}

struct CurrencyField: View {
    @Binding var currency: String
    var body: some View {
        Menu {
            ForEach(Money.currencies, id: \.self) { c in Button(c) { currency = c } }
        } label: {
            HStack { Text(currency).fontWeight(.medium); Spacer(); Image(systemName: "chevron.down").font(.footnote.weight(.bold)).foregroundStyle(Theme.ink3) }
                .foregroundStyle(Theme.ink).input()
        }
    }
}

/// Puts things next to each other, and starts a new line when they do not fit.
struct Flow: Layout {
    var gap: CGFloat = 8
    func sizeThatFits(proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) -> CGSize {
        let rows = place(subviews, proposal.width ?? .infinity)
        return CGSize(width: proposal.width ?? rows.width, height: rows.height)
    }
    func placeSubviews(in bounds: CGRect, proposal: ProposedViewSize, subviews: Subviews, cache: inout ()) {
        for (v, spot) in zip(subviews, place(subviews, bounds.width).spots) {
            v.place(at: CGPoint(x: bounds.minX + spot.minX, y: bounds.minY + spot.minY), proposal: ProposedViewSize(spot.size))
        }
    }
    private func place(_ views: Subviews, _ width: CGFloat) -> (spots: [CGRect], width: CGFloat, height: CGFloat) {
        var spots: [CGRect] = [], x: CGFloat = 0, y: CGFloat = 0, tall: CGFloat = 0, wide: CGFloat = 0
        for v in views {
            var s = v.sizeThatFits(.unspecified)
            s.width = min(s.width, width)
            if x > 0 && x + s.width > width { x = 0; y += tall + gap; tall = 0 }
            spots.append(CGRect(origin: CGPoint(x: x, y: y), size: s))
            x += s.width + gap; tall = max(tall, s.height); wide = max(wide, x - gap)
        }
        return (spots, wide, y + tall)
    }
}

/// People to tap on and off.
struct PeoplePicker: View {
    let members: [Member]
    @Binding var chosen: [Int]
    var body: some View {
        Flow {
            ForEach(members) { m in
                Chip(text: m.shown, on: chosen.contains(m.id)) { chosen.toggle(m.id) } lead: { Avatar(member: m, size: 30) }
            }
        }
    }
}
/// Only the coloured circles, for the many items of a receipt.
struct MiniPicker: View {
    let members: [Member]
    @Binding var chosen: [Int]
    var body: some View {
        Flow(gap: 4) {
            ForEach(members) { m in
                let on = chosen.contains(m.id)
                Button { chosen.toggle(m.id) } label: {
                    Avatar(member: m, size: 34).opacity(on ? 1 : 0.28)
                        .overlay { if on { Circle().stroke(Theme.brand, lineWidth: 2).padding(-3.5) } }.frame(width: 44, height: 44).contentShape(Rectangle())
                }.buttonStyle(.plain).accessibilityLabel(m.shown).accessibilityAddTraits(on ? .isSelected : [])
            }
        }
    }
}
extension Array where Element == Int {
    mutating func toggle(_ id: Int) { if contains(id) { removeAll { $0 == id } } else { append(id) } }
}

/// Asks before something is deleted.
struct ConfirmSheet: View {
    @Environment(\.dismiss) private var dismiss
    let title: String
    let text: String
    let button: String
    let action: () -> Void
    var body: some View {
        SheetPage(title: title) {
            Text(text).foregroundStyle(Theme.ink2)
        } bottom: {
            Button(button) { dismiss(); action() }.buttonStyle(.danger)
            Button(t("Cancel", "ยกเลิก", "Avbryt")) { dismiss() }.buttonStyle(.soft)
        }.presentationDetents([.height(320), .medium])
    }
}

// MARK: Fields

/// Marks the whole number in the field that was just tapped, so that typing replaces it.
@MainActor private func selectAll() {
    Task { UIApplication.shared.sendAction(#selector(UIResponder.selectAll(_:)), to: nil, from: nil, for: nil) }
}

/// An amount in 1/100, typed the way people write it.
struct AmountField: View {
    let title: String
    @Binding var value: Int?
    var align = TextAlignment.trailing
    @State private var text = ""
    @FocusState private var typing: Bool
    var body: some View {
        TextField(title, text: $text)
            .keyboardType(.numbersAndPunctuation).autocorrectionDisabled()
            .multilineTextAlignment(align).monospacedDigit()
            .focused($typing)
            .onChange(of: typing) { if typing { selectAll() } }
            .onAppear { text = value.map { Money.plain($0) } ?? "" }
            .onChange(of: text) { if typing { value = Money.parse(text) } }
            .onChange(of: value) { if !typing { text = value.map { Money.plain($0) } ?? "" } }
    }
}

struct NumberField: View {
    let title: String
    @Binding var value: Double?
    @State private var text = ""
    @FocusState private var typing: Bool
    private func shown() -> String { value.map { $0.formatted(.number.grouping(.never).precision(.fractionLength(0...6))) } ?? "" }
    var body: some View {
        TextField(title, text: $text)
            .keyboardType(.decimalPad).multilineTextAlignment(.trailing).monospacedDigit()
            .focused($typing)
            .onChange(of: typing) { if typing { selectAll() } }
            .onAppear { text = shown() }
            .onChange(of: text) { if typing { value = Money.number(text) } }
            .onChange(of: value) { if !typing { text = shown() } }
    }
}

/// Swiping back from the left edge still works without the system's top bar.
extension UINavigationController: @retroactive UIGestureRecognizerDelegate {
    override open func viewDidLoad() {
        super.viewDidLoad()
        interactivePopGestureRecognizer?.delegate = self
    }
    public func gestureRecognizerShouldBegin(_: UIGestureRecognizer) -> Bool { viewControllers.count > 1 }
}
