import StoreKitTest
import XCTest

/// Uses the app the way a person does, in groups that are thrown away afterwards.
final class WalkTests: XCTestCase {
    private var app: XCUIApplication!

    override func setUp() {
        continueAfterFailure = false
        app = XCUIApplication()
        app.launchArguments = ["-AppleLanguages", "(en)", "-AppleLocale", "en_GB"]
    }
    private func open(_ screen: String) { app.launchEnvironment["DEMO"] = screen; app.launch() }
    private func tap(_ name: String, line: UInt = #line) {
        let b = app.buttons[name].firstMatch
        XCTAssertTrue(b.waitForExistence(timeout: 10), "no button \(name)", line: line)
        b.tap()
    }
    private func see(_ text: String, line: UInt = #line) {
        let found = app.descendants(matching: .any).matching(NSPredicate(format: "label CONTAINS %@", text)).firstMatch
        XCTAssertTrue(found.waitForExistence(timeout: 10), "cannot see \(text)", line: line)
    }
    private func write(_ text: String, in field: XCUIElement, line: UInt = #line) {
        XCTAssertTrue(field.waitForExistence(timeout: 10), "no field", line: line)
        field.tap(); field.typeText(text)
    }

    func testMakeAGroupAndABill() {
        open("groups")
        tap("New group")
        write("Cabin trip\n", in: app.textFields["Lofoten 2027"])
        app.typeText("Nora\n")  // the return key goes to the next person
        app.typeText("Emil\n")
        tap("Make the group")
        see("No bills yet")

        tap("Add bill")
        tap("No receipt? Type the amount")
        tap("Next")
        see("Enter an amount first")
        write("250", in: app.textFields["0"].firstMatch)
        write("Taxi", in: app.textFields["Taxi, dinner …"])
        tap("Next")
        see("How do you split it?")
        see("125 kr")
        tap("Save bill")
        see("+125 kr")

        tap("See who pays whom")
        see("Emil pays you")
        tap("Paid")
        see("All settled")
        tap("Undo")
        see("Emil pays you")
    }

    func testCompareAReadingWithThePhoto() {
        open("scan")
        XCTAssertTrue(app.staticTexts["Did we read it right?"].waitForExistence(timeout: 60))
        see("may not match the receipt 100%")
        see("The receipt says 225.10 kr, but the items add up to 205.10 kr")
        tap("Next")
        see("choose which amount is right, first")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'OST'")).firstMatch.tap()
        see("Line 3 of 4")
        see("20 kr is missing")
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = "compare"; shot.lifetime = .keepAlways
        add(shot)
        let price = app.textFields["0"].firstMatch
        price.tap()
        price.typeText("109.80")  // replaces what was there
        see("Adds up")
        tap("Right, next")
        see("Line 4 of 4")
        let name = app.textFields["Item"].firstMatch
        name.tap()
        name.typeText(String(repeating: XCUIKeyboardKey.delete.rawValue, count: 12) + "Coffee beans")
        tap("Done")
        tap("Next")
        see("How do you split it?")
        tap("Save bill")

        tap("Add bill")   // the same receipt again
        XCTAssertTrue(app.staticTexts["Did we read it right?"].waitForExistence(timeout: 60))
        see("Coffee beans")
    }

    func testChangeAndDeleteABill() {
        open("bill")
        see("Fish soup")
        tap("Edit")
        see("Is this right?")
        tap("Next")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Equally'")).firstMatch.tap()
        tap("Save bill")
        see("your share 157.6")  // 473 kr for three

        app.buttons.matching(NSPredicate(format: "label CONTAINS 'Ferry'")).firstMatch.tap()
        tap("Delete")
        tap("Delete bill")
        see("2,573 kr in all")  // back in the list, without the 624 kr
        let ferry = app.buttons.matching(NSPredicate(format: "label CONTAINS 'Ferry'")).firstMatch
        XCTAssertTrue(ferry.waitForNonExistence(timeout: 10))
    }

    func testTheGroupMenu() {
        open("bills")
        tap("More")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'People'")).firstMatch.tap()
        write("Siri", in: app.textFields["Add person"])
        tap("Add")
        see("Siri")
        tap("Close")
        tap("More")
        tap("Delete group")
        see("deleted for good")
        app.buttons.matching(identifier: "Delete group").allElementsBoundByIndex.last!.tap()
        see("My groups")
        XCTAssertFalse(app.staticTexts["Lofoten"].exists)
    }

    /// Needs the relay that the workflow starts, with an invented group:  SAMPLE=1 node relay/dev.mjs 4400
    private let relay = "http://localhost:4400"

    func testShareAGroup() {
        app.launchEnvironment["RELAY"] = relay
        open("bills")
        tap("More")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Share with friends'")).firstMatch.tap()
        tap("Share the group")
        XCTAssertTrue(app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Invite friends'")).firstMatch.waitForExistence(timeout: 30))
        picture("invite")
        tap("Close")
        see("Fjord Mat")

        tap("Add bill")
        tap("No receipt? Type the amount")
        write("300", in: app.textFields["0"].firstMatch)
        write("Taxi", in: app.textFields["Taxi, dinner …"])
        tap("Next")
        tap("Save bill")
        see("Taxi")
        tap("Settle")
        tap("Remind")
        see("has not turned on notifications")

        tap("More")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Change the link'")).firstMatch.tap()
        app.buttons.matching(identifier: "Change the link").allElementsBoundByIndex.last!.tap()
        see("The link has been changed")
        tap("Bills")
        see("Taxi")
        tap("Back")
        see("Shared with friends")
        picture("list")
    }

    func testJoinAGroup() {
        app.launchEnvironment["RELAY"] = relay
        open("groups")
        tap("Join with a link")
        write("https://split.fillus.no/#/t/AQgPFh0kKzI5QEdOVVxjanF4f4aNlJuiqbC3vsXM09o\n", in: app.textFields["Invitation link"])
        see("Who are you?")
        see("Already uses this group")
        picture("join")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Sam'")).firstMatch.tap()
        tap("Join")
        see("Fløibanen")
        see("your share 140 kr")
        tap("More")
        tap("Leave the group")
        tap("Leave")
        see("My groups")
        XCTAssertFalse(app.staticTexts["Bergen"].exists)
    }
    private func picture(_ name: String) {
        let shot = XCTAttachment(screenshot: app.screenshot())
        shot.name = name; shot.lifetime = .keepAlways
        add(shot)
    }

    func testChangeTheLanguage() {
        open("groups")
        tap("Settings")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Language'")).firstMatch.tap()
        tap("Deutsch")
        see("Meine Gruppen")
        tap("Einstellungen")
        app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Sprache'")).firstMatch.tap()
        tap("Wie auf dem iPhone")
        see("My groups")
    }

    func testShoppingAndPlan() {
        open("shopping")
        tap("Add something to buy")
        write("Marshmallows", in: app.textFields["Coffee"])
        tap("Save")
        see("Marshmallows")
        tap("Bought: Marshmallows")
        tap("Plan")
        tap("Add to the plan")
        write("Sauna", in: app.textFields["Dinner by the harbour"])
        tap("Save")
        see("Sauna")
    }

    func testSubscribe() throws {
        let store = try SKTestSession(configurationFileNamed: "FillSplit")
        store.resetToDefaultState()
        store.clearTransactions()
        store.disableDialogs = true
        open("settings")
        tap("Get unlimited")
        see("Read unlimited receipts")
        let buy = app.buttons.matching(NSPredicate(format: "label BEGINSWITH 'Subscribe'")).firstMatch
        let shown = buy.waitForExistence(timeout: 30)
        let picture = XCTAttachment(screenshot: app.screenshot())  // also for App Review
        picture.name = "subscription"; picture.lifetime = .keepAlways
        add(picture)
        XCTAssertTrue(shown, "no button to subscribe: " + app.debugDescription)
        buy.tap()
        tap("Manage subscription")
    }
}
