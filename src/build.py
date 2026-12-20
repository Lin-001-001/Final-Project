#!/usr/bin/env python3
"""Internal helper: assemble the standalone index.html from source parts."""
import base64
from pathlib import Path

SRC = Path(__file__).resolve().parent
ROOT = SRC.parent
OUT = ROOT / "index.html"

template = (SRC / "template.html").read_text(encoding="utf-8")
css = (SRC / "styles.css").read_text(encoding="utf-8")
js = (SRC / "app.js").read_text(encoding="utf-8")
snapshot = (SRC / "snapshot.json").read_text(encoding="utf-8")
# Keep the embedded JSON inert inside <script>.
snapshot = snapshot.replace("<", "\\u003c").replace("\u2028", "\\u2028").replace("\u2029", "\\u2029")

def data_uri(path: Path) -> str:
    return "data:image/png;base64," + base64.b64encode(path.read_bytes()).decode("ascii")

# Official visual identity of the School of Artificial Intelligence, Shenzhen University (ai.szu.edu.cn).
ASSETS = SRC
logo_uri = data_uri(ASSETS / "szu_logo.png")
favicon_uri = data_uri(ASSETS / "szu_favicon.png")

html = (template.replace("/*__CSS__*/", css).replace("/*__SNAPSHOT__*/", snapshot).replace("/*__JS__*/", js)
        .replace("__ASSET_FAVICON__", favicon_uri).replace("__ASSET_LOGO__", logo_uri))
OUT.write_text(html, encoding="utf-8", newline="\n")
print(f"built {OUT} ({OUT.stat().st_size:,} bytes)")
