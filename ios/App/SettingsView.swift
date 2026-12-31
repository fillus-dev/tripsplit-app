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
            VStack(spacing: 12) {
                Image(systemName: "doc.viewfinder").font(.system(size: 52)).foregroundStyle(Theme.teal)
                Text(t("Read unlimited receipts", "อ่านใบเสร็จไม่จำกัด", "Les ubegrenset med kvitteringer")).font(.title.bold()).multilineTextAlignment(.center)
                Text(t("Without a subscription you get \(ScanAllowance.free) readings a month. Everything else in the app stays free.",
                       "ถ้าไม่สมัคร อ่านได้เดือนละ \(ScanAllowance.free) ครั้ง ส่วนอื่นของแอปใช้ฟรีเหมือนเดิม",
                       "Uten abonnement får du \(ScanAllowance.free) lesinger i måneden. Alt annet i appen er gratis.")).multilineTextAlignment(.center).foregroundStyle(.secondary)
            }.padding()
        }
        .storeButton(.visible, for: .restorePurchases, .cancellation)
        .subscriptionStorePolicyDestination(url: Links.privacy, for: .privacyPolicy)
        .subscriptionStorePolicyDestination(url: Links.terms, for: .termsOfService)
        .onInAppPurchaseCompletion { _, _ in
            await model.membership.refresh()
            if model.membership.unlimited { dismiss() }
        }
    }
}

struct SettingsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.dismiss) private var dismiss
    @State private var paywall = false
    @State private var manage = false
    @State private var login = false
    @State private var deleting = false
    var body: some View {
        NavigationStack {
            Form {
                Section {
                    if model.membership.unlimited {
                        Label(t("Unlimited", "ไม่จำกัด", "Ubegrenset"), systemImage: "checkmark.seal")
                        Button(t("Manage subscription", "จัดการสมาชิก", "Administrer abonnement")) { manage = true }
                    } else {
                        LabeledContent(t("Free this month", "ฟรีเดือนนี้", "Gratis denne måneden"), value: "\(model.membership.allowance.left())/\(ScanAllowance.free)")
                        Button(t("Get unlimited", "สมัครแบบไม่จำกัด", "Få ubegrenset")) { paywall = true }
                    }
                } header: { Text(t("Reading receipts", "อ่านใบเสร็จ", "Lese kvitteringer")) }
                footer: {
                    if !ReceiptReader.hasModel {
                        Text(t("Works on every iPhone. With Apple Intelligence turned on, difficult receipts are read better.", "ใช้ได้กับ iPhone ทุกเครื่อง ถ้าเปิด Apple Intelligence จะอ่านใบเสร็จยาก ๆ ได้ดีขึ้น", "Virker på alle iPhone-er. Med Apple Intelligence slått på leses vanskelige kvitteringer bedre."))
                    }
                }
                Section {
                    if let s = model.server {
                        LabeledContent(t("Server", "เซิร์ฟเวอร์", "Server"), value: s.address.host() ?? "")
                        Button(t("Log out", "ออกจากระบบ", "Logg ut")) { Task { await model.logOut() } }
                        Button(t("Delete account…", "ลบบัญชี…", "Slett konto…"), role: .destructive) { deleting = true }
                    } else {
                        Button(t("Connect to a server", "ต่อเซิร์ฟเวอร์", "Koble til en server")) { login = true }
                    }
                } header: { Text(t("Share with friends", "แชร์กับเพื่อน", "Del med venner")) }
                footer: { Text(t("Optional. Someone in your group runs a TripSplit server, and you all see the same bills.", "ไม่บังคับ ให้ใครสักคนในกลุ่มเปิดเซิร์ฟเวอร์ TripSplit แล้วทุกคนจะเห็นบิลเดียวกัน", "Valgfritt. En i gruppen kjører en TripSplit-server, og alle ser de samme regningene.")) }
                Section {
                    Link(t("Source code", "ซอร์สโค้ด", "Kildekode"), destination: Links.source)
                    Link(t("Privacy", "ความเป็นส่วนตัว", "Personvern"), destination: Links.privacy)
                } footer: { Text(t("Receipts are read on this phone. © 2026 Fill us", "ใบเสร็จอ่านในเครื่องนี้ © 2026 Fill us", "Kvitteringer leses på denne telefonen. © 2026 Fill us")) }
            }
            .paper()
            .navigationTitle(t("Settings", "ตั้งค่า", "Innstillinger")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .confirmationAction) { Button(t("Done", "เสร็จ", "Ferdig")) { dismiss() } } }
            .sheet(isPresented: $paywall) { PaywallView() }
            .sheet(isPresented: $login) { LoginView() }
            .sheet(isPresented: $deleting) { DeleteAccountView() }
            .manageSubscriptionsSheet(isPresented: $manage)
        }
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
        NavigationStack {
            Form {
                Section {
                    TextField("trips.example.com", text: $address).keyboardType(.URL).textInputAutocapitalization(.never).autocorrectionDisabled()
                } header: { Text(t("Server address or invitation link", "ที่อยู่เซิร์ฟเวอร์หรือลิงก์เชิญ", "Serveradresse eller invitasjonslenke")) }
                Section {
                    Picker("", selection: $new) { Text(t("Log in", "เข้าสู่ระบบ", "Logg inn")).tag(false); Text(t("New account", "สมัครใหม่", "Ny konto")).tag(true) }.pickerStyle(.segmented)
                    if new { TextField(t("Name", "ชื่อ", "Navn"), text: $name).textContentType(.name) }
                    TextField(t("Phone number", "เบอร์โทร", "Telefonnummer"), text: $phone).keyboardType(.phonePad).textContentType(.telephoneNumber)
                    SecureField(t("6-digit PIN", "PIN 6 หลัก", "6-sifret PIN"), text: $pin).keyboardType(.numberPad)
                }
                Button(new ? t("Make account", "สมัคร", "Opprett konto") : t("Log in", "เข้าสู่ระบบ", "Logg inn")) { go() }
                    .disabled(busy || pin.count != 6 || phone.isEmpty || (new && name.isEmpty))
            }
            .paper()
            .navigationTitle(t("Connect to a server", "ต่อเซิร์ฟเวอร์", "Koble til en server")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "ยกเลิก", "Avbryt")) { dismiss() } } }
            .problem($problem)
        }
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
        NavigationStack {
            Form {
                if !blocking.isEmpty {
                    Section(t("You still share bills in", "คุณยังมีบิลร่วมกับคนอื่นใน", "Du deler fortsatt regninger i")) { ForEach(blocking, id: \.self) { Text($0) } }
                } else if ready {
                    if !gone.isEmpty { Section(t("These groups are deleted too", "กลุ่มเหล่านี้จะถูกลบด้วย", "Disse gruppene slettes også")) { ForEach(gone, id: \.self) { Text($0) } } }
                    Section {
                        SecureField(t("6-digit PIN", "PIN 6 หลัก", "6-sifret PIN"), text: $pin).keyboardType(.numberPad)
                        Button(t("Delete my account", "ลบบัญชีของฉัน", "Slett kontoen min"), role: .destructive) {
                            Task { do { try await model.server?.deleteAccount(pin: pin); model.use(nil); dismiss() } catch { problem = words(error) } }
                        }.disabled(pin.count != 6)
                    } footer: { Text(t("This cannot be undone. Groups on this phone stay.", "ย้อนกลับไม่ได้ กลุ่มในเครื่องนี้ยังอยู่", "Dette kan ikke angres. Grupper på denne telefonen blir værende.")) }
                } else { ProgressView() }
            }
            .paper()
            .navigationTitle(t("Delete account", "ลบบัญชี", "Slett konto")).navigationBarTitleDisplayMode(.inline)
            .toolbar { ToolbarItem(placement: .cancellationAction) { Button(t("Cancel", "ยกเลิก", "Avbryt")) { dismiss() } } }
            .problem($problem)
            .task { do { if let a = try await model.server?.beforeDeleting() { gone = a.gone; blocking = a.blocking }; ready = true } catch { problem = words(error) } }
        }
    }
}
