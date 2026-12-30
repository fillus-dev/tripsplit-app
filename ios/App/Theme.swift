import SwiftUI
import TripSplitCore

/// Warm paper, white cards, teal.
enum Theme {
    static let paper = dyn(0xF6F4EE, 0x121413)
    static let card = dyn(0xFFFFFF, 0x1D2120)
    static let teal = dyn(0x0F6B5C, 0x3FB8A1)
    static let mint = dyn(0xDDF0EA, 0x173A33)
    static let plus = dyn(0x167A3E, 0x5BD08A)
    static let minus = dyn(0xB3261E, 0xFF8A80)
    private static func dyn(_ light: UInt32, _ dark: UInt32) -> Color {
        Color(UIColor { c in
            let h = c.userInterfaceStyle == .dark ? dark : light
            return UIColor(red: CGFloat(h >> 16 & 0xFF) / 255, green: CGFloat(h >> 8 & 0xFF) / 255, blue: CGFloat(h & 0xFF) / 255, alpha: 1)
        })
    }
}

extension View {
    func paper() -> some View { scrollContentBackground(.hidden).background(Theme.paper.ignoresSafeArea()) }
    /// Shows a problem until it is dismissed.
    func problem(_ text: Binding<String?>) -> some View {
        alert(text.wrappedValue ?? "", isPresented: Binding(get: { text.wrappedValue != nil }, set: { if !$0 { text.wrappedValue = nil } })) {
            Button("OK") {}
        }
    }
}

struct Avatar: View {
    let name: String
    var on = true
    var body: some View {
        Text(String(name.prefix(1)).uppercased())
            .font(.footnote.weight(.semibold))
            .foregroundStyle(on ? Theme.teal : .secondary)
            .frame(width: 30, height: 30)
            .background(on ? Theme.mint : Color.secondary.opacity(0.12), in: Circle())
            .accessibilityHidden(true)
    }
}

/// People to tap on and off.
struct PeoplePicker: View {
    let members: [Member]
    @Binding var chosen: [Int]
    var body: some View {
        ScrollView(.horizontal, showsIndicators: false) {
            HStack(spacing: 8) {
                ForEach(members) { m in
                    let on = chosen.contains(m.id)
                    Button { if on { chosen.removeAll { $0 == m.id } } else { chosen.append(m.id) } } label: {
                        Text(m.shown).font(.subheadline).padding(.horizontal, 12).padding(.vertical, 7)
                            .foregroundStyle(on ? Theme.teal : .secondary)
                            .background(on ? Theme.mint : Color.secondary.opacity(0.1), in: Capsule())
                    }
                    .buttonStyle(.plain)
                    .accessibilityAddTraits(on ? .isSelected : [])
                }
            }
        }
    }
}

/// An amount in 1/100, typed the way people write it.
struct AmountField: View {
    let title: String
    @Binding var value: Int?
    @State private var text = ""
    @FocusState private var typing: Bool
    var body: some View {
        TextField(title, text: $text)
            .keyboardType(.numbersAndPunctuation).autocorrectionDisabled()
            .multilineTextAlignment(.trailing).monospacedDigit()
            .focused($typing)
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
            .onAppear { text = shown() }
            .onChange(of: text) { if typing { value = Money.number(text) } }
            .onChange(of: value) { if !typing { text = shown() } }
    }
}
