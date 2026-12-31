"""Every text in the app must exist in every file in App/Languages, with the same blanks. English, Thai and Norwegian are in the code."""
import glob, json, os, re, sys

here = os.path.dirname(os.path.abspath(__file__))
WHOLE = re.compile(r"^(at|steps|left|count( - next\.count)?|ScanAllowance\.free|[\w.]+\.count)$")  # these are whole numbers, and Swift calls them %lld

def texts():
    for path in sorted(glob.glob(os.path.join(here, "App", "*.swift")) + glob.glob(os.path.join(here, "Shared", "*.swift"))):
        code = open(path, encoding="utf-8").read()
        for found in re.finditer(r'(?<![A-Za-z_.])t\(\s*"', code):
            i, key = found.end(), ""
            while code[i] != '"':
                if code.startswith("\\(", i):
                    start, depth, i = i + 2, 1, i + 2
                    while depth:
                        depth += {"(": 1, ")": -1}.get(code[i], 0)
                        i += 1
                    key += "%lld" if WHOLE.match(code[start:i - 1]) else "%@"
                else:
                    key += code[i]
                    i += 1
            yield key

blanks = lambda s: re.findall(r"%lld|%@", s)
wanted, wrong = set(texts()), []
files = sorted(glob.glob(os.path.join(here, "App", "Languages", "*.json")))
for path in files:
    name, have = os.path.basename(path), json.load(open(path, encoding="utf-8"))
    wrong += [f"{name}: missing: {k}" for k in sorted(wanted - have.keys())]
    wrong += [f"{name}: not used: {k}" for k in sorted(have.keys() - wanted)]
    wrong += [f"{name}: other blanks: {k}" for k, v in have.items() if blanks(k) != blanks(v) or not v.strip()]
print("\n".join(wrong) or f"{len(wanted)} texts in {len(files)} languages, all there")
sys.exit(bool(wrong) or not files)
