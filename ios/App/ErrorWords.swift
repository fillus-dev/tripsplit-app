import Foundation
import TripSplitCore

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
    case "no_connection": return t("No connection. Try again when you are online.", "ไม่มีอินเทอร์เน็ต ลองใหม่เมื่อออนไลน์", "Ingen forbindelse. Prøv igjen når du er på nett.")
    case "room_gone", "room_unknown", "wrong_pass", "wrong_key": return t("This group has been deleted, or its link has been changed. Ask a friend for the new link.", "กลุ่มนี้ถูกลบ หรือเปลี่ยนลิงก์แล้ว ขอลิงก์ใหม่จากเพื่อน", "Gruppen er slettet, eller lenken er endret. Be en venn om den nye lenken.")
    case "changed": return t("Somebody else changed the group at the same time. Try again.", "มีคนอื่นแก้กลุ่มพร้อมกัน ลองอีกครั้ง", "Noen andre endret gruppen samtidig. Prøv igjen.")
    case "too_large": return t("That is too large to share", "ใหญ่เกินกว่าจะแชร์ได้", "Dette er for stort til å deles")
    case "too_many_photos": return t("This group cannot hold more photos", "กลุ่มนี้เก็บรูปเพิ่มไม่ได้แล้ว", "Gruppen har ikke plass til flere bilder")
    case "too_many": return t("Too many tries. Wait a minute.", "ลองถี่เกินไป รอสักนาที", "For mange forsøk. Vent et minutt.")
    case "newer_app": return t("This group was made with a newer FillSplit. Update the app to open it.", "กลุ่มนี้สร้างจาก FillSplit รุ่นใหม่กว่า อัปเดตแอปก่อน", "Gruppen er laget med en nyere FillSplit. Oppdater appen for å åpne den.")
    case "member_uses_group": return t("This person uses the group on their own phone", "คนนี้เปิดกลุ่มในมือถือตัวเองอยู่", "Personen bruker gruppen på sin egen telefon")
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
