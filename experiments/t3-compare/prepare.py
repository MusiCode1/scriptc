"""Reproduce the server input for both compilers from the pinned public sources."""
import re
from pathlib import Path


def rewrite(file, *changes):
    text = file.read_text()
    for before, after in changes:
        if text.count(before) != 1:
            raise ValueError(f"Unexpected input in {file}: {before!r}")
        text = text.replace(before, after)
    # pnpm may have hard-linked the file into a shared store.
    file.unlink()
    file.write_text(text)


contracts = Path("packages/contracts/src/environmentHttp.ts")
names = re.search(
    r"const EnvironmentOrchestrationThreadSnapshotErrors = \[([^\]]+)\]",
    contracts.read_text(),
)
if not names:
    raise ValueError("Missing environment error list")
errors = ["EnvironmentRequestInvalidError", *re.findall(r"\b\w+Error\b", names[1])]
rewrite(
    contracts,
    (
        "[EnvironmentRequestInvalidError, ...EnvironmentOrchestrationThreadSnapshotErrors]",
        "[\n" + "".join(f"        {name},\n" for name in errors) + "      ]",
    ),
)

# Use the same JS input for the native Effect experiment on both revisions.
dist = Path("apps/server/node_modules/effect/dist")
rewrite(dist / "Formatter.js", ("Object.prototype.__lookupGetter__", "undefined"))
rewrite(
    dist / "crypto/internal/chacha.js",
    ("const merged = Object.assign(defaults, opts);", "  const merged = { ...defaults, ...opts };"),
)
rewrite(
    dist / "crypto/internal/md5.js",
    (
        "return Uint8Array.from({\n    length: 64\n  }, (_, i) => S[Math.floor(i / 16)][i % 4]);",
        "  const shifts = new Uint8Array(64);\n"
        "  for (let i = 0; i < 64; i++) shifts[i] = S[Math.floor(i / 16)][i % 4];\n"
        "  return shifts;",
    ),
)
hex_file = dist / "encoding/Hex.js"
digit = next(line.strip() for line in hex_file.read_text().splitlines() if "const digit =" in line)
rewrite(
    hex_file,
    (
        "Uint8Array.from({\n  length: 256\n}, (_, charCode) => {\n"
        f"  {digit}\n  return digit === -1 ? 255 : digit;\n}});",
        "(() => {\n  const codes = new Uint8Array(256);\n"
        "  for (let charCode = 0; charCode < 256; charCode++) {\n"
        f"    {digit}\n    codes[charCode] = digit === -1 ? 255 : digit;\n"
        "  }\n  return codes;\n})();",
    ),
)
base64 = dist / "internal/base64.js"
getters = [line for line in base64.read_text().splitlines() if line.startswith("const typedArray")]
if len(getters) != 4:
    raise ValueError("Unexpected typed array accessors")
rewrite(
    base64,
    ("\n".join(getters), "const scriptcBase64DirectAccess = true;"),
    ("const byteLength = typedArrayByteLength.call(bytes);", "  const byteLength = bytes.byteLength;"),
    ("return Buffer.from(typedArrayBuffer.call(bytes), typedArrayByteOffset.call(bytes),",
     "  return Buffer.from(bytes.buffer, bytes.byteOffset,"),
)
