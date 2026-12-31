# Changelog

## 2026-12-31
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
