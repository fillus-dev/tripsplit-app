import SwiftUI
import TripSplitCore
import UserNotifications

/// Hands over what the system sends: the address of this phone, links and taps on notifications.
@MainActor final class Delegate: NSObject, UIApplicationDelegate, @preconcurrency UNUserNotificationCenterDelegate {
    let model = AppModel()
    func application(_: UIApplication, didFinishLaunchingWithOptions _: [UIApplication.LaunchOptionsKey: Any]? = nil) -> Bool {
        UNUserNotificationCenter.current().delegate = self
        return true
    }
    func application(_: UIApplication, didRegisterForRemoteNotificationsWithDeviceToken token: Data) {
        Task { await model.register(token: token.map { String(format: "%02x", $0) }.joined()) }
    }
    func userNotificationCenter(_: UNUserNotificationCenter, willPresent _: UNNotification) async -> UNNotificationPresentationOptions {
        model.arrived()
        return [.banner, .list, .sound]
    }
    func userNotificationCenter(_: UNUserNotificationCenter, didReceive answer: UNNotificationResponse) async {
        if let room = answer.notification.request.content.userInfo["r"] as? String { await model.open(room: room) }
    }
}

/// Which notifications this phone wants.
@MainActor @Observable final class Notifications {
    static let kinds: [GroupNote.Kind] = [.bill, .payment, .remind]
    /// Nil until the phone has been asked.
    private(set) var allowed: Bool?
    private(set) var off = Set((UserDefaults.standard.stringArray(forKey: "notifications off") ?? []).compactMap(GroupNote.Kind.init))
    @ObservationIgnored var token: String?

    /// The same name for this phone every time, so that the relay replaces its old address.
    private static let id: String = {
        if let old = Keychain.read("phone") { return String(decoding: old, as: UTF8.self) }
        let new = UUID().uuidString.replacingOccurrences(of: "-", with: "").lowercased()
        Keychain.write("phone", Data(new.utf8))
        return new
    }()
    var device: SharedBook.Device? {
        guard let token, allowed == true, off.count < Self.kinds.count else { return nil }
        #if DEBUG
        let sandbox = true
        #else
        let sandbox = false
        #endif
        return .init(id: Self.id, token: token, sandbox: sandbox, off: off.sorted { $0.rawValue < $1.rawValue })
    }

    func start(asking: Bool) async {
        if ProcessInfo.processInfo.environment["DEMO"] != nil { return }
        let center = UNUserNotificationCenter.current()
        if asking { _ = try? await center.requestAuthorization(options: [.alert, .sound]) }
        switch await center.notificationSettings().authorizationStatus {
        case .notDetermined: allowed = nil
        case .denied: allowed = false
        default: allowed = true
        }
        if allowed == true { UIApplication.shared.registerForRemoteNotifications() }
    }
    func turn(_ kind: GroupNote.Kind, on: Bool) {
        if on { off.remove(kind) } else { off.insert(kind) }
        UserDefaults.standard.set(off.map(\.rawValue), forKey: "notifications off")
    }
}

struct NotificationsView: View {
    @Environment(AppModel.self) private var model
    @Environment(\.openURL) private var openURL
    @Environment(\.scenePhase) private var phase
    var body: some View {
        SheetPage(title: t("Notifications", "การแจ้งเตือน", "Varsler")) {
            switch model.notifications.allowed {
            case false?:
                Note(text: t("Notifications are turned off for FillSplit in the settings of this phone.", "ปิดการแจ้งเตือนของ FillSplit ไว้ในการตั้งค่าของเครื่องนี้", "Varsler er slått av for FillSplit i innstillingene på denne telefonen."), icon: "bell.slash.fill")
                Button(t("Open the settings", "เปิดการตั้งค่า", "Åpne innstillingene")) { if let url = URL(string: UIApplication.openNotificationSettingsURLString) { openURL(url) } }.buttonStyle(.ghost)
            case nil:
                Button { Task { await model.notifications.start(asking: true) } } label: { Label(t("Turn on notifications", "เปิดการแจ้งเตือน", "Slå på varsler"), systemImage: "bell.fill") }.buttonStyle(.main)
            case true?:
                VStack(spacing: 0) {
                    ForEach(Notifications.kinds, id: \.self) { k in
                        if k != Notifications.kinds.first { Theme.line2.frame(height: 1) }
                        Toggle(isOn: Binding(get: { !model.notifications.off.contains(k) }, set: { model.notifications.turn(k, on: $0); Task { await model.register() } })) { Text(word(k)).fontWeight(.medium) }
                            .tint(Theme.brand).padding(.horizontal, 16).padding(.vertical, 14)
                    }
                }.card()
            }
            Note(text: t("The text is encrypted. Only the members of the group can read it.", "ข้อความถูกเข้ารหัส มีแต่คนในกลุ่มที่อ่านได้", "Teksten er kryptert. Bare medlemmene i gruppen kan lese den."), icon: "lock.fill", info: true)
        }
        .presentationDetents([.medium, .large])
        .task(id: phase) { await model.notifications.start(asking: false) }
    }
    private func word(_ k: GroupNote.Kind) -> String {
        switch k {
        case .bill, .edit: t("New and changed bills", "บิลใหม่และบิลที่แก้", "Nye og endrede regninger")
        case .payment: t("Somebody has paid you", "มีคนโอนให้คุณ", "Noen har betalt deg")
        case .remind: t("Reminders to pay", "เตือนให้จ่าย", "Påminnelser om å betale")
        }
    }
}
