# Changelog

## 2026-12-30
- First version of this repository: the server without anything personal, and the start of the iPhone app.
- The receipt reader is a choice (`AI_PROVIDER`: off, ollama, openai, anthropic) and off by default.
- The reader understands more receipts: `1,250.00`, `$` in front, `10,00-` as a discount, Thai totals, American dates, AM and PM, prices on the line below the name.
- The text of receipts is only kept with `SCAN_LOG=1`. The visitor's address is only taken from a header that `CLIENT_IP_HEADER` names.
