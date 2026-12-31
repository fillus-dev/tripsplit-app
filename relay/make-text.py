"""Writes public/text/<language>.json: the texts of the web page in every language. Most come from the app, the others from words.json. Run it after a text has changed."""
import glob, json, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
read = lambda *p: open(os.path.join(here, *p), encoding="utf-8").read()
page = "".join(read("public", f) for f in ("core.js", "scan.js", "app.js", "sw.js"))
own = json.loads(read("words.json"))
app = "".join(open(f, encoding="utf-8").read() for f in sorted(glob.glob(os.path.join(here, "../ios/App/*.swift")) + glob.glob(os.path.join(here, "../ios/Shared/*.swift"))))

def literals(code):
    """The three texts in t("English", "Thai", "Norwegian"), with %@ for what is filled in."""
    for m in re.finditer(r'(?<![A-Za-z_.])t\(', code):
        i, found = m.end(), []
        while code[i] in " \n,\"":
            if code[i] != '"': i += 1; continue
            i += 1; text = ""
            while code[i] != '"':
                if code.startswith("\\(", i):
                    depth, i, text = 1, i + 2, text + "%@"
                    while depth: depth += {"(": 1, ")": -1}.get(code[i], 0); i += 1
                else: text += code[i]; i += 1
            i += 1; found.append(text)
        if len(found) == 3: yield found

inside = {en: {"th": th, "no": no} for en, th, no in literals(app)}
files = {l: json.loads(read("../ios/App/Languages", f"{l}.json")) for l in "sv da de fr es pt ja zh".split()}
wanted = sorted({m[2].replace("\\'", "'") for m in re.finditer(r"""(['"])((?:\\.|(?!\1).)*)\1""", page) if m[2] in inside or m[2] in own or re.search(r"\bt\($", page[:m.start()])})
wrong, out = [], {l: {} for l in ["no", "th", *files]}
for key in wanted:
    for l in out:
        text = own.get(key, {}).get(l) or (inside.get(key, {}).get(l) if l in ("no", "th") else files[l].get(key))
        if not text or text.count("%@") != key.count("%@"): wrong.append(f"{l}: {key}")
        else: out[l][key] = text
if unused := own.keys() - set(wanted): wrong += [f"not used: {k}" for k in unused]
for l, texts in out.items():
    with open(os.path.join(here, "public/text", f"{l}.json"), "w", encoding="utf-8", newline="\n") as f: f.write(json.dumps(texts, ensure_ascii=False, indent=0) + "\n")
print("\n".join(wrong) or f"{len(wanted)} texts in {len(out)} languages")
sys.exit(bool(wrong))
