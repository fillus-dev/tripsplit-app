# FillSplit

Split the bills of a trip, a home or a group of friends. Take a photo of the receipt, tap who had what, and see who pays whom.

> The iPhone app is new and has not been released yet. The website in `server/` works.

| Folder | What it is |
|---|---|
| `ios/` | The app for iPhone and iPad (SwiftUI, iOS 17 or later) |
| `relay/` | Passes encrypted groups between phones, with a web page for phones without the app (Cloudflare Workers, D1) |
| `server/` | TripSplit, the website and the API that friends share (Node, SQLite) |
| `fixtures/` | Made-up receipts and bills with the right answers, so that the app and the server read and count alike |

## The app

It works without a server: groups stay on the phone, and receipts are read on the phone with Apple's text recognition and the rules in `ios/Core`. To share a group, send its link to your friends. The group is encrypted on the phone, and the relay in `relay/` cannot read it: see [SECURITY.md](SECURITY.md). You can also connect the app to a TripSplit server of your own.

The version in the App Store will have a few free readings a month and a subscription for unlimited readings. That limit is in `ScanAllowance.swift`. If you build the app yourself, you may change it.

The app is called FillSplit. The server and the code inside keep the older name TripSplit.

It speaks English, Norwegian, Swedish, Danish, German, French, Spanish, Portuguese, Thai, Japanese and Chinese. Corrections are welcome in `ios/App/Languages`. The first three languages of the app, English, Thai and Norwegian, are next to each other in the code.

To build it on a Mac: `brew install xcodegen`, then `cd ios && xcodegen && open FillSplit.xcodeproj`. The core is tested with `swift test` in `ios/Core`, also on Linux. See [PRIVACY.md](PRIVACY.md).

## Run the relay

`node relay/dev.mjs` starts it on your computer with Node 22.13 or later, at http://localhost:4400. To put it on Cloudflare, make a D1 database, load `relay/schema.sql`, and change the names in `relay/wrangler.jsonc`. Notifications on iPhones need a key from Apple, in the secrets `APNS_KEY` and `APNS_KEY_ID`. The web page reads receipts with files from the release `reader-1` of this repository. `relay/reader.mjs` made them, and `READER` in `relay/wrangler.jsonc` says where they are. The address of the relay is in `ios/App/AppModel.swift` and `ios/FillSplit.entitlements`.

## Run the server

```
cd server
cp .env.example .env        # set BASE_URL and SESSION_SECRET
docker compose up -d --build
```

Open http://localhost:4300. Everything is kept in `server/data`, so that is the folder to back up.
Without Docker: Node 22.13 or later, `npm ci`, `npm run dev`.

## Who reads the receipts

On the website you choose, with `AI_PROVIDER` in `.env`:

| Value | What it does |
|---|---|
| `off` | People type the lines themselves. This is the default |
| `ollama` | Open models on your own machine, free, and no photo leaves it. A graphics card makes it a lot faster |
| `openai` | Any server with the OpenAI chat API and a model that sees pictures. Set `OPENAI_BASE_URL` and `OPENAI_MODEL` |
| `anthropic` | The Claude API. Set `ANTHROPIC_API_KEY` |

For `ollama`:

```
docker compose --profile ollama up -d
docker compose exec ollama ollama pull glm-ocr
docker compose exec ollama ollama pull qwen3:4b-instruct
```

The models have their own licenses. With `openai` and `anthropic` the photos go to that service.

## Tests

`npm test` in `server/`, `node --test` in `relay/`. After a change in the reader or the split math, run `node fixtures/make.js`. After a change in the texts of the app or the web page, run `python relay/make-text.py`.

## License

[Apache 2.0](LICENSE), copyright 2026 Fill us. You may use, change and share the code.
