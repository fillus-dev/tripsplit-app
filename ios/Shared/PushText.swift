import TripSplitCore

extension GroupNote {
    /// The notification in the language of the app, for the person with this number.
    func text(for me: Int) -> String {
        let mine = Money.text(amounts[me] ?? 0, currency)
        return switch kind {
        case .bill: t("\(by) added “\(title)”. Your share is \(mine).", "\(by) เพิ่ม “\(title)” ส่วนของคุณ \(mine)", "\(by) la til «\(title)». Din del er \(mine).")
        case .edit: t("\(by) changed “\(title)”. Your share is \(mine).", "\(by) แก้ “\(title)” ส่วนของคุณ \(mine)", "\(by) endret «\(title)». Din del er \(mine).")
        case .payment: t("\(by) has paid you \(mine)", "\(by) โอนให้คุณแล้ว \(mine)", "\(by) har betalt deg \(mine)")
        case .remind: t("\(by) reminds you: you owe \(mine)", "\(by) เตือนว่าคุณค้างจ่าย \(mine)", "\(by) minner deg på at du skylder \(mine)")
        }
    }
}
