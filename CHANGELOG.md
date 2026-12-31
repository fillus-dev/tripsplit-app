# Changelog

## 2026-12-31
- **The iPhone app has its own look**, the one of the website: own colours, headline letters (Anuphan), cards, bottom bar and a bill in steps, light and dark (`ios/App/Theme.swift` and all screens).
- **Eight more languages**: Swedish, Danish, German, French, Spanish, Portuguese, Japanese and Chinese, one file each in `ios/App/Languages`, and a choice in Settings. `ios/check-languages.py` finds missing texts. Written by an AI, not yet read by native speakers. New currency: BRL.
- **Receipts that bend in the hand**: names got the price of the line next to them, because one slope was used for the whole photo. Now every price follows the slope of the text around it (`ReceiptLayout.swift`), and a faint "100 50" is read as 100.50. A price that lands on an "Antall:" or "Rabatt:" line goes to the item above, also on the server.
- **Names over two or three lines** are put together also for the first item, after a "TILBUD" in front of the name, for "5x140g", and when the second line starts with a capital letter (only when all prices add up). Bar codes between the items no longer count as items without a price.
- **VAT columns and tables** (Europris): the VAT percent is no longer part of the name or the price, "49,90 kr  99,80" goes to the name above, and the VAT table is not an item. When the line with the total was not read, the total comes from the payment or that table, so a wrong digit gives a warning.
- **Compare with the photo**: after a reading the app says that it may not match the receipt 100%. Tapping a line zooms the photo to it, with the name and the price below to correct. Lines that are probably wrong are marked, and a bill whose items do not add up to the printed total has to be corrected or decided before it goes on.
- **Better first readings**: photos are read at a higher resolution, a reading that does not add up is tried once more on a cleaned-up photo, and a price is replaced when Apple's second guess is the only one that makes the receipt add up.
- **Totals and digits are checked against the whole receipt**: the total can come from all lines of the VAT table together (one line of it was taken for the total), and an amount printed twice beats one printed once. With a sure total, a digit that looks like another (32,90 for 52,90) is corrected when only one line fits, and marked. A brand read in two ways (EEVITAL, ELVITAL) is corrected or marked. Dates like "28 12 2026" are read. Not yet tried on real photos.
- **The app remembers corrected names** per shop, on the phone only (`ReadingMemory`), with a button in Settings to clear them.
- Tapping an amount selects it, so that typing replaces the old number. Before, the new digits landed in front of the old ones.
- `ios.yml` uses the app like a person (`ios/Walk`) and tests only what is chosen: `core`, `walk`, `screens` or `all`. A push runs nothing, a pull request runs the core tests, `testflight` only sends.
- **The rules read far more real receipts.** They were tried on 18 real receipts from the Norwegian and Swedish shops (kept out of this repo). Lines and total right: 4 before, 15 now, counted on the same receipts the rules were written for. New: prices on a line of their own, above or below the name; group prices ("Sum mix"); a tip below the total; receipts with only a payment line; "2 stk a 49,90"; a count in front; names over two lines. Free items (0,00) are left out. One made-up receipt for each in `fixtures/texts.json`. Files: `server/ai.js`, `ios/Core/Sources/TripSplitCore/ReceiptParser.swift`. The text came from the server's own text recognition, not Apple's, so real iPhone results can differ.
- A reading that does not add up no longer uses one of the free readings. Settings says that Apple Intelligence helps with difficult receipts, on phones where it is off or missing.
- The iPhone app is called FillSplit (bundle id `no.fillus.fillsplit`, subscription `no.fillus.fillsplit.unlimited.monthly`, planned at 29 kr a month). The server keeps the name TripSplit.
- `ios.yml` also archives the app for a real iPhone, and can send it to TestFlight with the four Apple secrets. Build 1.0 (4) was sent.

## 2026-12-30
- iPhone app: groups on the phone or on a server, five ways to split, reading receipts on the phone, settling, shopping, plans. English, Thai and Norwegian.
- Five free readings a month, and a monthly subscription for unlimited (`no.fillus.tripsplit.unlimited.monthly`). Not yet made in App Store Connect, so buying is untested.
- Workflow `ios.yml` builds the app on a Mac, tests the reader with drawn receipts and takes pictures.
- First version of this repository: the server without anything personal, and the start of the iPhone app.
- The receipt reader is a choice (`AI_PROVIDER`: off, ollama, openai, anthropic) and off by default.
- The reader understands more receipts: `1,250.00`, `$` in front, `10,00-` as a discount, Thai totals, American dates, AM and PM, prices on the line below the name.
- The text of receipts is only kept with `SCAN_LOG=1`. The visitor's address is only taken from a header that `CLIENT_IP_HEADER` names.
