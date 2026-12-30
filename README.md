# TripSplit

Split the bills of a trip, a home or a group of friends. Take a photo of the receipt, tap who had what, and see who pays whom.

> The iPhone app is being built and cannot be used yet. The website in `server/` works.

| Folder | What it is |
|---|---|
| `ios/` | The app for iPhone (SwiftUI), in progress |
| `server/` | The website and the API that friends share (Node, SQLite) |
| `fixtures/` | Made-up receipts and bills with the right answers, so that the app and the server read and count alike |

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

`npm test` in `server/`. After a change in the reader or the split math, run `node fixtures/make.js`.

## License

[Apache 2.0](LICENSE), copyright 2026 Fill us. You may use, change and share the code.
