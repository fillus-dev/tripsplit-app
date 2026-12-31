import SwiftUI
import TripSplitCore

/// For pictures and walks through the app: groups that are forgotten afterwards.
final class DemoRooms: RoomStore, @unchecked Sendable {
    private var all: [String: RoomPass] = [:]
    private let lock = NSLock()
    func passes() -> [RoomPass] { lock.withLock { Array(all.values) } }
    func keep(_ pass: RoomPass, room: String) { lock.withLock { all[room] = pass } }
    func forget(room: String) { lock.withLock { all[room] = nil } }
}

/// Before a group of this phone goes to friends.
struct ShareView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    let trip: Int
    let done: (GroupRef) -> Void
    @State private var busy = false
    @State private var problem: String?
    var body: some View {
        SheetPage(title: t("Share with friends", "แชร์กับเพื่อน", "Del med venner")) {
            VStack(alignment: .leading, spacing: 14) {
                point("person.2.fill", t("Everyone sees and changes the same group", "ทุกคนเห็นและแก้กลุ่มเดียวกัน", "Alle ser og endrer den samme gruppen"))
                point("globe", t("With an iPhone they use the app. On other phones the link opens in the browser.", "iPhone ใช้แอป มือถืออื่นเปิดลิงก์ในเบราว์เซอร์", "Med iPhone bruker de appen. På andre telefoner åpnes lenken i nettleseren."))
                point("lock.fill", t("Everything is encrypted on your phone. We cannot read it.", "ทุกอย่างเข้ารหัสในเครื่องคุณ เราอ่านไม่ได้", "Alt krypteres på telefonen din. Vi kan ikke lese det."))
            }.card(18)
            Note(text: t("Everyone with the link can see and change this group", "ทุกคนที่มีลิงก์เห็นและแก้กลุ่มนี้ได้", "Alle med lenken kan se og endre gruppen"), icon: "link", info: true)
        } bottom: {
            Button {
                busy = true
                Task {
                    defer { busy = false }
                    do { let ref = try await model.share(trip); dismiss(); done(ref) } catch { problem = words(error) }
                }
            } label: { if busy { ProgressView().tint(Theme.brandInk) } else { Text(t("Share the group", "แชร์กลุ่มนี้", "Del gruppen")) } }.buttonStyle(.main).disabled(busy)
        }
        .problem($problem).interactiveDismissDisabled(busy)
    }
    private func point(_ icon: String, _ text: String) -> some View {
        HStack(spacing: 14) { Tile(icon: icon, color: Theme.brand); Text(text).fixedSize(horizontal: false, vertical: true) }
    }
}

/// A friend's link: which group is it, and who are you in it?
struct JoinView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State var secret: String?
    let done: (GroupRef) -> Void
    @State private var link = ""
    @State private var group: StoredGroup?
    @State private var chosen: Int?
    @State private var name = ""
    @State private var busy = false
    @State private var problem: String?
    private var clean: String { name.trimmingCharacters(in: .whitespacesAndNewlines) }

    var body: some View {
        SheetPage(title: group?.trip.name ?? t("Join a group", "เข้ากลุ่ม", "Bli med i en gruppe")) {
            if let group {
                Question(text: t("Who are you?", "คุณคือใคร", "Hvem er du?"), sub: t("Choose your name. Then you see the same bills as the others.", "เลือกชื่อของคุณ แล้วจะเห็นบิลเดียวกับคนอื่น", "Velg navnet ditt. Da ser du de samme regningene som de andre."))
                Rows(items: group.members) { m in
                    Button { chosen = m.id; name = "" } label: {
                        Line(title: m.name, sub: group.joined?.contains(m.id) == true ? t("Already uses this group", "ใช้กลุ่มนี้อยู่แล้ว", "Bruker gruppen allerede") : nil) { Avatar(member: m) } end: { Tick(on: chosen == m.id) }
                    }.buttonStyle(RowButtonStyle()).accessibilityAddTraits(chosen == m.id ? .isSelected : [])
                }
                if let chosen, group.joined?.contains(chosen) == true {
                    Note(text: t("Somebody already uses this name. Continue if it is you on another device.", "มีคนใช้ชื่อนี้อยู่แล้ว ไปต่อได้ถ้าเป็นคุณในอีกเครื่อง", "Noen bruker allerede dette navnet. Fortsett hvis det er deg på en annen enhet."))
                }
                Labeled(label: t("Not in the list?", "ไม่มีชื่อคุณ?", "Ikke på listen?")) {
                    TextField(t("Your name", "ชื่อคุณ", "Navnet ditt"), text: $name).textContentType(.givenName).input().onChange(of: name) { if !clean.isEmpty { chosen = nil } }
                }.padding(.top, 8)
            } else if secret != nil { Spinner().frame(maxWidth: .infinity).padding(40) } else {
                Text(t("Open the invitation link that a friend sent you, or paste it here.", "เปิดลิงก์เชิญที่เพื่อนส่งมา หรือวางตรงนี้", "Åpne invitasjonslenken fra en venn, eller lim den inn her.")).foregroundStyle(Theme.ink2)
                TextField(t("Invitation link", "ลิงก์เชิญ", "Invitasjonslenke"), text: $link).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().submitLabel(.go).onSubmit(read).input()
            }
        } bottom: {
            if group != nil { Button(t("Join", "เข้าร่วม", "Bli med"), action: join).buttonStyle(.main).disabled(busy || (chosen == nil && clean.isEmpty)) }
            else if secret == nil { Button(t("Next", "ต่อไป", "Neste"), action: read).buttonStyle(.main).disabled(link.isEmpty) }
        }
        .problem($problem)
        .task(id: secret) {
            guard let secret, group == nil else { return }
            do { group = try await model.shared?.look(secret) } catch is CancellationError {} catch { problem = words(error); self.secret = nil }
        }
    }
    private func read() {
        if let s = RoomKeys.secret(in: link) { secret = s } else { problem = t("That is not an invitation link", "นี่ไม่ใช่ลิงก์เชิญ", "Det er ikke en invitasjonslenke") }
    }
    private func join() {
        guard let secret, let shared = model.shared else { return }
        busy = true
        Task {
            defer { busy = false }
            do {
                let id = try await shared.join(secret, member: chosen, name: clean)
                dismiss()
                done(GroupRef(place: .shared, id: id))
                await model.joined()
            } catch { problem = words(error) }
        }
    }
}
