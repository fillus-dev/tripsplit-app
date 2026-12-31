import TripSplitCore
import UserNotifications

/// The relay cannot read what it sends. This opens the notification on the phone, before it is shown.
final class NotificationService: UNNotificationServiceExtension {
    private var show: ((UNNotificationContent) -> Void)?
    private var content = UNMutableNotificationContent()

    override func didReceive(_ request: UNNotificationRequest, withContentHandler show: @escaping (UNNotificationContent) -> Void) {
        self.show = show
        content = request.content.mutableCopy() as! UNMutableNotificationContent
        if let room = content.userInfo["r"] as? String, let sealed = content.userInfo["m"] as? String,
           let pass = KeychainRooms().pass(room: room), let note = RoomKeys(secret: pass.secret)?.note(sealed) {
            content.title = note.group
            content.body = note.text(for: pass.me)
        }
        show(content)
    }
    /// "Something new in the group" is better than nothing.
    override func serviceExtensionTimeWillExpire() { show?(content) }
}
