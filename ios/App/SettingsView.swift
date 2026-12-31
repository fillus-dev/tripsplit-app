import StoreKit
import SwiftUI
import TripSplitCore

enum Links {
    static let source = URL(string: "https://github.com/fillus-dev/tripsplit-app")!
    static let privacy = URL(string: "https://github.com/fillus-dev/tripsplit-app/blob/main/PRIVACY.md")!
    static let terms = URL(string: "https://www.apple.com/legal/internet-services/itunes/dev/stdeula/")!
}

/// Apple's own page for subscriptions: it shows the price, the period and the button.
struct PaywallView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    var body: some View {
        SubscriptionStoreView(productIDs: [Membership.monthly]) {
            VStack(spacing: 14) {
                Tile(icon: "doc.viewfinder", color: Theme.brand, size: 84)
                Text(t("Read unlimited receipts", "อ่านใบเสร็จไม่จำกัด", "Les ubegrenset med kvitteringer")).font(.display(30)).multilineTextAlignment(.center)
                Text(t("Without a subscription you get \(ScanAllowance.free) readings a month. Everything else in the app stays free.",
                       "ถ้าไม่สมัคร อ่านได้เดือนละ \(ScanAllowance.free) ครั้ง ส่วนอื่นของแอปใช้ฟรีเหมือนเดิม",
                       "Uten abonnement får du \(ScanAllowance.free) lesinger i måneden. Alt annet i appen er gratis.")).multilineTextAlignment(.center).foregroundStyle(Theme.ink2)
            }.padding(24).foregroundStyle(Theme.ink).containerBackground(Theme.bg, for: .subscriptionStoreFullHeight)
        }
        .background(Theme.bg)
        .tint(Theme.brand)
        .presentationCornerRadius(26)
        .storeButton(.visible, for: .restorePurchases, .redeemCode, .cancellation)
        .subscriptionStorePolicyDestination(url: Links.privacy, for: .privacyPolicy)
        .subscriptionStorePolicyDestination(url: Links.terms, for: .termsOfService)
        .onInAppPurchaseCompletion { _, _ in
            await model.membership.refresh()
            if model.membership.unlimited { dismiss() }
        }
    }
}

struct SettingsView: View {
    enum Sheet: String, Identifiable { case paywall, login, delete, forget, notifications; var id: String { rawValue } }
    @Environment(AppModel.self) private var model
    @State private var manage = false
    @State private var redeem = false
    @State private var sheet: Sheet?
    var body: some View {
        SheetPage(title: t("Settings", "ตั้งค่า", "Innstillinger")) {
            readings
            if model.shared != nil {
                Heading(text: t("Shared with friends", "แชร์กับเพื่อน", "Delt med venner"))
                Button { sheet = .notifications } label: { Line(title: t("Notifications", "การแจ้งเตือน", "Varsler"), sub: t("Bills, payments and reminders", "บิล การโอน และการเตือน", "Regninger, betalinger og påminnelser")) { Tile(icon: "bell.fill") } end: { Chevron() } }.buttonStyle(RowButtonStyle()).card()
            }
            Heading(text: t("Your own server", "เซิร์ฟเวอร์ของคุณเอง", "Din egen server"))
            VStack(spacing: 0) {
                if let s = model.server {
                    Line(title: s.address.host() ?? "", sub: t("Connected", "เชื่อมต่อแล้ว", "Tilkoblet")) { Tile(icon: "checkmark", color: Theme.get) } end: {}
                    Theme.line2.frame(height: 1)
                    Button { Task { await model.logOut() } } label: { Line(title: t("Log out", "ออกจากระบบ", "Logg ut")) { Tile(icon: "rectangle.portrait.and.arrow.right") } end: { Chevron() } }
                    Theme.line2.frame(height: 1)
                    Button { sheet = .delete } label: { Line(title: t("Delete account", "ลบบัญชี", "Slett konto")) { Tile(icon: "trash", color: Theme.owe) } end: { Chevron() } }
                } else {
                    Button { sheet = .login } label: {
                        Line(title: t("Connect to a server", "ต่อเซิร์ฟเวอร์", "Koble til en server"), sub: t("Only for those who run TripSplit themselves", "สำหรับคนที่เปิดเซิร์ฟเวอร์ TripSplit เอง", "Bare for dem som kjører TripSplit selv")) { Tile(icon: "link") } end: { Chevron() }
                    }
                }
            }.buttonStyle(RowButtonStyle()).card()
            Heading(text: t("About", "เกี่ยวกับแอป", "Om appen"))
            VStack(spacing: 0) {
                Menu {
                    Button(t("As on the phone", "ตามเครื่อง", "Som på telefonen")) { Words.chosen = nil }
                    ForEach(Words.names, id: \.0) { l in Button(l.1) { Words.chosen = l.0 } }
                } label: {
                    Line(title: t("Language", "ภาษา", "Språk"), sub: Words.names.first { $0.0 == Words.language }?.1) { Tile(icon: "globe") } end: { Chevron() }
                }
                if model.memory.count > 0 {
                    Theme.line2.frame(height: 1)
                    Button { sheet = .forget } label: { Line(title: t("Learned from your corrections", "จำจากที่คุณแก้", "Lært av rettelsene dine"), sub: t("Names: \(model.memory.count)", "\(model.memory.count) ชื่อ", "Navn: \(model.memory.count)")) { Tile(icon: "brain") } end: { Chevron() } }
                }
                Theme.line2.frame(height: 1)
                Link(destination: Links.source) { Line(title: t("Source code", "ซอร์สโค้ด", "Kildekode"), sub: t("FillSplit is open source", "FillSplit เป็น open source", "FillSplit er åpen kildekode")) { Tile(icon: "chevron.left.forwardslash.chevron.right") } end: { Chevron() } }
                Theme.line2.frame(height: 1)
                Link(destination: Links.privacy) { Line(title: t("Privacy", "ความเป็นส่วนตัว", "Personvern"), sub: t("Receipts are read on this phone", "ใบเสร็จอ่านในเครื่องนี้", "Kvitteringer leses på denne telefonen")) { Tile(icon: "lock.fill") } end: { Chevron() } }
            }.buttonStyle(RowButtonStyle()).card()
            Text("© 2026 Fill us").font(.footnote).foregroundStyle(Theme.ink3).frame(maxWidth: .infinity).padding(.top, 8)
        }
        .sheet(item: $sheet) { s in
            switch s {
            case .paywall: PaywallView()
            case .notifications: NotificationsView()
            case .login: LoginView()
            case .delete: DeleteAccountView()
            case .forget:
                ConfirmSheet(title: t("Forget the corrections?", "ล้างสิ่งที่จำไว้?", "Glemme rettelsene?"),
                             text: t("When you correct a name, the app uses it the next time it reads the same shop's receipts. This stays on this phone. Your bills do not change.", "เวลาคุณแก้ชื่อ แอปจะใช้ชื่อนั้นตอนอ่านบิลร้านเดิมครั้งหน้า ข้อมูลอยู่ในเครื่องนี้ บิลของคุณไม่เปลี่ยน", "Når du retter et navn, bruker appen det neste gang den leser kvitteringer fra samme butikk. Dette blir på denne telefonen. Regningene dine endres ikke."),
                             button: t("Forget", "ล้าง", "Glem")) { model.forget() }
            }
        }
        .manageSubscriptionsSheet(isPresented: $manage)
        .offerCodeRedemption(isPresented: $redeem) { _ in Task { await model.membership.refresh() } }
    }

    private var readings: some View {
        let m = model.membership, left = m.allowance.left()
        return VStack(alignment: .leading, spacing: 10) {
            Text(t("Reading receipts", "อ่านใบเสร็จ", "Lese kvitteringer")).font(.subheadline).foregroundStyle(Theme.ink2)
            if m.unlimited {
                Text(t("Unlimited", "ไม่จำกัด", "Ubegrenset")).font(.display(30)).foregroundStyle(Theme.brand)
                if m.forever { Text(t("For good, with nothing to renew", "ใช้ได้ตลอด ไม่ต้องต่ออายุ", "For alltid, ingenting å fornye")).font(.subheadline).foregroundStyle(Theme.ink2) }
                if m.subscribed { Button(t("Manage subscription", "จัดการสมาชิก", "Administrer abonnement")) { manage = true }.buttonStyle(.ghost) }
            } else if m.tester {
                Text(t("Unlimited", "ไม่จำกัด", "Ubegrenset")).font(.display(30)).foregroundStyle(Theme.brand)
                Text(t("Free while you test the app from TestFlight", "ฟรีระหว่างที่คุณทดสอบแอปจาก TestFlight", "Gratis mens du tester appen fra TestFlight")).font(.subheadline).foregroundStyle(Theme.ink2)
                Button(t("See the subscription", "ดูแบบสมัครสมาชิก", "Se abonnementet")) { sheet = .paywall }.buttonStyle(.ghost)
            } else {
                Text(t("\(left) of \(ScanAllowance.free) free left", "ฟรีอีก \(left) จาก \(ScanAllowance.free) ครั้ง", "\(left) av \(ScanAllowance.free) gratis igjen")).font(.display(28))
                HStack(spacing: 6) { ForEach(0..<ScanAllowance.free, id: \.self) { Capsule().fill($0 < left ? Theme.brand : Theme.line).frame(height: 7) } }.accessibilityHidden(true)
                Text(t("New ones every month", "ได้ใหม่ทุกเดือน", "Nye hver måned")).font(.subheadline).foregroundStyle(Theme.ink2)
                Button(t("Get unlimited", "สมัครแบบไม่จำกัด", "Få ubegrenset")) { sheet = .paywall }.buttonStyle(.main).padding(.top, 4)
            }
            if !m.forever { Button(t("I have a code", "มีโค้ด", "Jeg har en kode")) { redeem = true }.buttonStyle(.ghost) }
            if !ReceiptReader.hasModel {
                Text(t("Works on every iPhone. With Apple Intelligence turned on, difficult receipts are read better.", "ใช้ได้กับ iPhone ทุกเครื่อง ถ้าเปิด Apple Intelligence จะอ่านใบเสร็จยาก ๆ ได้ดีขึ้น", "Virker på alle iPhone-er. Med Apple Intelligence slått på leses vanskelige kvitteringer bedre.")).font(.footnote).foregroundStyle(Theme.ink3)
            }
        }.card(20, radius: 24)
    }
}

struct LoginView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var address = ""
    @State private var new = false
    @State private var name = ""
    @State private var phone = ""
    @State private var pin = ""
    @State private var busy = false
    @State private var problem: String?
    var body: some View {
        SheetPage(title: t("Connect to a server", "ต่อเซิร์ฟเวอร์", "Koble til en server")) {
            Labeled(label: t("Server address or invitation link", "ที่อยู่เซิร์ฟเวอร์หรือลิงก์เชิญ", "Serveradresse eller invitasjonslenke")) {
                TextField("trips.example.com", text: $address).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled().input()
            }
            Segments(options: [(false, t("Log in", "เข้าสู่ระบบ", "Logg inn")), (true, t("New account", "สมัครใหม่", "Ny konto"))], chosen: $new).padding(.vertical, 6)
            if new { Labeled(label: t("Name", "ชื่อ", "Navn")) { TextField("", text: $name).textContentType(.name).input() } }
            Labeled(label: t("Phone number", "เบอร์โทร", "Telefonnummer")) { TextField("", text: $phone).keyboardType(.phonePad).textContentType(.telephoneNumber).input() }
            Labeled(label: t("6-digit PIN", "PIN 6 หลัก", "6-sifret PIN")) { SecureField("", text: $pin).keyboardType(.numberPad).input() }
        } bottom: {
            Button(new ? t("Make account", "สมัคร", "Opprett konto") : t("Log in", "เข้าสู่ระบบ", "Logg inn")) { go() }
                .buttonStyle(.main).disabled(busy || pin.count != 6 || phone.isEmpty || (new && name.isEmpty))
        }
        .problem($problem)
    }
    private func go() {
        guard let (url, invite) = ServerBook.parse(address) else {
            problem = t("Check the address. It must be https, unless the server is on your own network.", "ตรวจที่อยู่อีกที ต้องเป็น https ยกเว้นเซิร์ฟเวอร์ในวงเน็ตของคุณเอง", "Sjekk adressen. Den må være https, med mindre serveren er på ditt eget nettverk.")
            return
        }
        busy = true
        Task {
            defer { busy = false }
            do {
                let door = ServerBook(address: url, key: nil)
                try await door.check()
                let book = new ? try await door.register(name: name, phone: phone, pin: pin, language: Words.language) : try await door.logIn(phone: phone, pin: pin)
                model.use(book)
                if let invite { _ = try await book.join(invite) }
                await model.reload()
                dismiss()
            } catch { problem = words(error) }
        }
    }
}

struct DeleteAccountView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var gone: [String] = []
    @State private var blocking: [String] = []
    @State private var pin = ""
    @State private var ready = false
    @State private var problem: String?
    var body: some View {
        SheetPage(title: t("Delete account", "ลบบัญชี", "Slett konto")) {
            if !blocking.isEmpty {
                Text(t("You still share bills in", "คุณยังมีบิลร่วมกับคนอื่นใน", "Du deler fortsatt regninger i")).foregroundStyle(Theme.ink2)
                names(blocking)
            } else if ready {
                if !gone.isEmpty {
                    Text(t("These groups are deleted too", "กลุ่มเหล่านี้จะถูกลบด้วย", "Disse gruppene slettes også")).foregroundStyle(Theme.ink2)
                    names(gone)
                }
                Labeled(label: t("6-digit PIN", "PIN 6 หลัก", "6-sifret PIN")) { SecureField("", text: $pin).keyboardType(.numberPad).input() }
                Note(text: t("This cannot be undone. Groups on this phone stay.", "ย้อนกลับไม่ได้ กลุ่มในเครื่องนี้ยังอยู่", "Dette kan ikke angres. Grupper på denne telefonen blir værende."))
            } else { Spinner().frame(maxWidth: .infinity).padding(40) }
        } bottom: {
            if ready && blocking.isEmpty {
                Button(t("Delete my account", "ลบบัญชีของฉัน", "Slett kontoen min")) {
                    Task { do { try await model.server?.deleteAccount(pin: pin); model.use(nil); dismiss() } catch { problem = words(error) } }
                }.buttonStyle(.danger).disabled(pin.count != 6)
            }
        }
        .problem($problem)
        .task { do { if let a = try await model.server?.beforeDeleting() { gone = a.gone; blocking = a.blocking }; ready = true } catch { problem = words(error) } }
    }
    private func names(_ all: [String]) -> some View {
        VStack(alignment: .leading, spacing: 8) { ForEach(all, id: \.self) { Text($0).fontWeight(.semibold) } }.card(16)
    }
}
