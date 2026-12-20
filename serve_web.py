#!/usr/bin/env python3
"""halo — local web shell for the existing NumPy multimodal retrieval engine.

This file is purely additive: it imports the course code in
``project4-multimodal-student/`` unchanged and exposes it over HTTP so the
single-page front end (``index.html``) can run live text -> photo and
photo -> caption searches.

Usage
-----
    python serve_web.py                 # http://127.0.0.1:8010
    python serve_web.py --port 9000
    python serve_web.py --host 0.0.0.0  # optional LAN sharing

Endpoints
---------
    GET  /                      index.html
    GET  /demo_data/images/...  the ten demo photos
    GET  /api/health            engine status
    GET  /api/gallery           ten-row gallery metadata
    GET  /api/cases             curated PPT reference cases
    POST /api/search/text       {"query": "a panda"}
    POST /api/search/image      {"index": 7}  or  {"image": "data:image/...;base64,..."}

Only the Python standard library, NumPy and Pillow are required.
"""
from __future__ import annotations

import os

# Keep BLAS threads modest on laptops; set before importing NumPy.
os.environ.setdefault("OPENBLAS_NUM_THREADS", "4")
os.environ.setdefault("OMP_NUM_THREADS", "4")

import argparse
import base64
import binascii
import csv
import json
import re
import sys
import tempfile
import threading
import time
import traceback
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlparse

ROOT = Path(__file__).resolve().parent
PROJECT = ROOT / "project4-multimodal-student"
if not PROJECT.is_dir():
    # Packaged halo-web/ sits next to the course folder.
    PROJECT = ROOT.parent / "project4-multimodal-student"
DEMO_DIR = PROJECT / "demo_data"
INDEX_HTML = ROOT / "index.html"

# Import the course modules read-only: never drop __pycache__ into their folder.
sys.dont_write_bytecode = True

if str(PROJECT) not in sys.path:
    sys.path.insert(0, str(PROJECT))

import numpy as np  # noqa: E402
from clip import CLIP  # noqa: E402  (existing course module, untouched)

TOPIC_LABELS = {
    "arts_culture": "Arts & Culture",
    "food": "Food",
    "health_science": "Health & Science",
    "homes_lifestyle": "Homes & Lifestyle",
    "society_economy": "Society & Economy",
    "sports": "Sports",
    "technology_transport": "Auto & Tech",
    "travel": "Travel",
}

CASE_LABELS = {
    0: "Naomi Watts",
    1: "Ice cream",
    2: "Mary Todd Lincoln",
    3: "Hatch storefront",
    4: "Birds over a field",
    5: "The Athletic",
    6: "Vintage Tucker",
    7: "Panda",
    8: "Michelangelo",
    9: "Conservator",
}

MAX_BODY_BYTES = 16 * 1024 * 1024      # JSON envelope (base64 included)
MAX_IMAGE_BYTES = 10 * 1024 * 1024     # decoded upload
DATA_URL_RE = re.compile(r"^data:image/(png|jpe?g|webp|gif|bmp);base64,(.+)$", re.I | re.S)
MIME_SUFFIX = {"png": ".png", "jpeg": ".jpg", "jpg": ".jpg", "webp": ".webp", "gif": ".gif", "bmp": ".bmp"}


def _read_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def _round_list(values, digits=6):
    return [round(float(v), digits) for v in values]


class RetrievalEngine:
    """Thin, read-only wrapper around the existing NumPy CLIP implementation."""

    def __init__(self, project_dir: Path = PROJECT):
        t0 = time.perf_counter()
        self.project_dir = project_dir
        self.demo_dir = project_dir / "demo_data"
        self.model = CLIP(project_dir / "openclip.npz")
        self.lock = threading.Lock()

        cases_doc = _read_json(self.demo_dir / "cases.json")
        source_rows = cases_doc["gallery"]

        csv_meta = {}
        with (self.demo_dir / "data.csv").open(encoding="utf-8-sig", newline="") as handle:
            for record in csv.DictReader(handle):
                csv_meta[record.get("article_id", "")] = record

        self.gallery = []
        self.image_paths = []
        self.image_names = set()
        for i, row in enumerate(source_rows):
            extra = csv_meta.get(row.get("article_id", ""), {})
            filename = Path(row["image"]).name
            self.image_names.add(filename)
            self.image_paths.append(self.demo_dir / row["image"])
            published = str(extra.get("published_at", ""))
            self.gallery.append({
                "index": i,
                "row": i + 1,
                "row_label": f"{i + 1:02d}",
                "article_id": row.get("article_id", ""),
                "headline": row.get("headline", ""),
                "caption": row.get("caption", ""),
                "text": row.get("text", ""),
                "topic": row.get("topic", ""),
                "topic_label": TOPIC_LABELS.get(row.get("topic", ""), row.get("topic", "").replace("_", " ").title()),
                "section": str(extra.get("section", "")),
                "published_at": published,
                "year": published[:4] if len(published) >= 4 else "",
                "image": f"/demo_data/images/{filename}",
                "url": row.get("url", ""),
            })

        # Resolve expected gallery indices for the ten curated PPT cases.
        id_to_index = {g["article_id"]: g["index"] for g in self.gallery}
        self.cases = []
        for case in cases_doc.get("cases", []):
            q_index = int(case["query_index"])
            self.cases.append({
                "case_id": case["case_id"],
                "direction": case["direction"],
                "query_index": q_index,
                "expected_index": id_to_index.get(case.get("expected_article_id", ""), -1),
                "expected_article_id": case.get("expected_article_id", ""),
                "label": CASE_LABELS.get(q_index, f"Row {q_index + 1:02d}"),
            })

        # Embed the fixed ten-row gallery once with the existing encoders.
        t_embed = time.perf_counter()
        self.images = np.concatenate(
            [self.model.encode_image(path) for path in self.image_paths]
        ).astype(np.float32, copy=False)
        self.texts = np.asarray(
            self.model.encode_text([row["text"] for row in source_rows]),
            dtype=np.float32,
        )
        self.embed_seconds = round(time.perf_counter() - t_embed, 2)
        self.load_seconds = round(time.perf_counter() - t0, 2)

    # ------------------------------------------------------------------ utils
    def _vector_preview(self, vector, bins: int = 64):
        """Fold a 512-d unit vector into 64 interpretable buckets for the UI."""
        flat = np.asarray(vector, dtype=np.float32).reshape(-1)
        bins = min(bins, flat.size)
        chunk = flat.size // bins
        if chunk < 1:
            return _round_list(flat, 4)
        folded = flat[: bins * chunk].reshape(bins, chunk).mean(axis=1)
        return _round_list(folded, 4)

    def _entry(self, rank: int, index: int, score: float):
        g = self.gallery[index]
        return {
            "rank": rank,
            "index": index,
            "row": g["row"],
            "row_label": g["row_label"],
            "score": round(float(score), 6),
            "article_id": g["article_id"],
            "headline": g["headline"],
            "caption": g["caption"],
            "text": g["text"],
            "topic": g["topic"],
            "topic_label": g["topic_label"],
            "section": g["section"],
            "published_at": g["published_at"],
            "year": g["year"],
            "image": g["image"],
            "url": g["url"],
        }

    def _finish(self, mode, query, scores, vector, latency_s, *, query_image=None, query_row=None, query_name=None):
        scores = np.asarray(scores, dtype=np.float32).reshape(-1)
        # The course model's stable rank helper returns candidate indices.
        order = [int(i) for i in self.model.rank(scores)]
        entries = [self._entry(rank, index, scores[index]) for rank, index in enumerate(order, 1)]
        top_score = float(scores[order[0]])
        second_score = float(scores[order[1]]) if len(order) > 1 else 0.0
        return {
            "ok": True,
            "mode": mode,
            "query": query,
            "query_image": query_image,
            "query_row": query_row,
            "query_name": query_name,
            "rows": len(order),
            "scores": _round_list(scores, 6),
            "order": order,
            "top": entries,
            "stats": {
                "top_score": round(top_score, 6),
                "runner_up": round(second_score, 6),
                "margin": round(top_score - second_score, 6),
                "mean": round(float(scores.mean()), 6),
                "min": round(float(scores.min()), 6),
                "max": round(float(scores.max()), 6),
                "top_index": order[0],
                "top_row": order[0] + 1,
            },
            "vector": self._vector_preview(vector, 64),
            "vector_dim": int(np.asarray(vector).size),
            "vector_bins": 64,
            "vector_tower": "text" if mode == "text_to_image" else "image",
            "latency_ms": round(latency_s * 1000, 1),
            "engine": "numpy",
            "model": "OpenCLIP ViT-B/32",
        }

    # ---------------------------------------------------------------- queries
    def search_text(self, query: str):
        query = (query or "").strip()
        if not query:
            raise ValueError("Type a description first — for example “a panda”.")
        if len(query) > 400:
            raise ValueError("Please keep the query under 400 characters.")
        t0 = time.perf_counter()
        q = self.model.encode_text(query)[0]
        scores = self.model.similarity(self.images, q[None, :])[:, 0]
        return self._finish("text_to_image", query, scores, q, time.perf_counter() - t0)

    def search_image_index(self, index: int):
        if isinstance(index, bool) or not isinstance(index, int):
            raise ValueError("index must be an integer")
        if not 0 <= index < len(self.gallery):
            raise ValueError(f"index must be between 0 and {len(self.gallery) - 1}")
        t0 = time.perf_counter()
        q = self.images[index]
        scores = self.model.similarity(q[None, :], self.texts)[0]
        g = self.gallery[index]
        result = self._finish(
            "image_to_text",
            f"Row {g['row_label']} photo",
            scores,
            q,
            time.perf_counter() - t0,
            query_image=g["image"],
            query_row=index,
            query_name=f"Row {g['row_label']} · {g['headline']}",
        )
        return result

    def search_image_path(self, path: Path, display_name: str | None = None):
        t0 = time.perf_counter()
        q = self.model.encode_image(path)[0]
        scores = self.model.similarity(q[None, :], self.texts)[0]
        name = (display_name or Path(path).name)[:120]
        return self._finish(
            "image_to_text",
            "Uploaded photo",
            scores,
            q,
            time.perf_counter() - t0,
            query_image=None,
            query_row=None,
            query_name=name,
        )

    def search_image_data_url(self, data_url: str, display_name: str | None = None):
        if not isinstance(data_url, str):
            raise ValueError("Missing image data.")
        match = DATA_URL_RE.match(data_url.strip())
        if not match:
            raise ValueError("Unsupported image. Use PNG, JPEG, WebP, GIF or BMP.")
        kind = match.group(1).lower()
        payload = match.group(2)
        try:
            raw = base64.b64decode(payload, validate=True)
        except (binascii.Error, ValueError) as exc:
            raise ValueError("The uploaded image could not be decoded.") from exc
        if not raw:
            raise ValueError("The uploaded image is empty.")
        if len(raw) > MAX_IMAGE_BYTES:
            raise ValueError("Image is larger than 10 MB. Try a smaller photo.")
        suffix = MIME_SUFFIX.get(kind, ".img")
        tmp_path = None
        try:
            with tempfile.NamedTemporaryFile(prefix="halo-upload-", suffix=suffix, delete=False) as tmp:
                tmp.write(raw)
                tmp_path = Path(tmp.name)
            return self.search_image_path(tmp_path, display_name=display_name)
        except (OSError, ValueError) as exc:
            # Pillow raises UnidentifiedImageError (an OSError subclass).
            if isinstance(exc, ValueError) and str(exc).startswith("Unsupported"):
                raise
            raise ValueError("That file could not be read as an image.") from exc
        finally:
            if tmp_path is not None:
                try:
                    tmp_path.unlink(missing_ok=True)
                except OSError:
                    pass

    def health(self):
        return {
            "ok": True,
            "status": "ready",
            "app": "halo",
            "model": "OpenCLIP ViT-B/32",
            "rows": len(self.gallery),
            "dim": int(self.images.shape[1]),
            "image_embeddings": list(self.images.shape),
            "text_embeddings": list(self.texts.shape),
            "load_seconds": self.load_seconds,
            "embed_seconds": self.embed_seconds,
            "backend": f"NumPy {np.__version__} · Pillow · Python stdlib HTTP",
            "weights": "openclip.npz",
            "existing_code_untouched": True,
        }


class HaloHandler(BaseHTTPRequestHandler):
    server_version = "halo/1.0"
    protocol_version = "HTTP/1.1"

    # ------------------------------------------------------------ responses
    def _send(self, status: int, body: bytes, content_type: str, *, cache: str = "no-store", extra=None):
        self.send_response(status)
        self.send_header("Content-Type", content_type)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", cache)
        self.send_header("X-Content-Type-Options", "nosniff")
        if extra:
            for key, value in extra.items():
                self.send_header(key, value)
        self.end_headers()
        if self.command != "HEAD":
            try:
                self.wfile.write(body)
            except (BrokenPipeError, ConnectionResetError):
                pass

    def _json(self, status: int, payload):
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self._send(status, body, "application/json; charset=utf-8")

    def _error(self, status: int, message: str):
        self._json(status, {"ok": False, "error": message})

    # --------------------------------------------------------------- helpers
    @property
    def engine(self) -> RetrievalEngine:
        return self.server.engine  # type: ignore[attr-defined]

    def _route(self):
        return unquote(urlparse(self.path).path)

    def _serve_index(self):
        if not INDEX_HTML.is_file():
            self._error(404, "index.html is missing next to serve_web.py")
            return
        self._send(200, INDEX_HTML.read_bytes(), "text/html; charset=utf-8", cache="no-store")

    def _serve_image(self, name: str):
        if "/" in name or "\\" in name or ".." in name or name not in self.engine.image_names:
            self._error(404, "Unknown demo image")
            return
        path = self.engine.demo_dir / "images" / name
        if not path.is_file():
            self._error(404, "Demo image file is missing")
            return
        self._send(200, path.read_bytes(), "image/jpeg", cache="public, max-age=3600")

    def _read_json_body(self):
        raw_length = self.headers.get("Content-Length", "0")
        try:
            length = int(raw_length)
        except ValueError:
            length = 0
        if length <= 0:
            raise ValueError("Request body is empty.")
        if length > MAX_BODY_BYTES:
            raise ValueError("Request is too large.")
        raw = self.rfile.read(length)
        try:
            payload = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError) as exc:
            raise ValueError("Request body must be valid JSON.") from exc
        if not isinstance(payload, dict):
            raise ValueError("Request body must be a JSON object.")
        return payload

    # ------------------------------------------------------------------- GET
    def do_GET(self):
        path = self._route()
        try:
            if path in ("/", "/index.html"):
                self._serve_index()
            elif path.startswith("/demo_data/images/"):
                self._serve_image(path[len("/demo_data/images/"):])
            elif path == "/api/health":
                self._json(200, self.engine.health())
            elif path == "/api/gallery":
                self._json(200, {"ok": True, "rows": self.engine.gallery, "count": len(self.engine.gallery)})
            elif path == "/api/cases":
                self._json(200, {
                    "ok": True,
                    "cases": self.engine.cases,
                    "selection": "Fine-tuned full-pool Top-1 examples from the course deck; the ten-row demo is a curated check, not dataset accuracy.",
                })
            elif path == "/favicon.ico":
                self._send(204, b"", "image/x-icon")
            else:
                self._error(404, "Not found")
        except Exception:  # pragma: no cover - defensive
            traceback.print_exc()
            self._error(500, "Internal server error")

    def do_HEAD(self):
        self.do_GET()

    # ------------------------------------------------------------------ POST
    def do_POST(self):
        path = self._route()
        if path not in ("/api/search/text", "/api/search/image"):
            self._error(404, "Not found")
            return
        try:
            payload = self._read_json_body()
            if path == "/api/search/text":
                with self.engine.lock:
                    result = self.engine.search_text(str(payload.get("query", "")))
            else:
                if "index" in payload and payload["index"] is not None:
                    with self.engine.lock:
                        result = self.engine.search_image_index(payload["index"])
                else:
                    data_url = payload.get("image", "")
                    name = payload.get("name")
                    with self.engine.lock:
                        result = self.engine.search_image_data_url(data_url, display_name=str(name) if name else None)
            self._json(200, result)
        except ValueError as exc:
            self._error(400, str(exc))
        except (BrokenPipeError, ConnectionResetError):
            pass
        except Exception:  # pragma: no cover - defensive
            traceback.print_exc()
            self._error(500, "The local engine hit an unexpected error. Check the server console.")

    # --------------------------------------------------------------- logging
    def log_message(self, fmt, *args):
        # Concise request log: [halo] 13:20:01 POST /api/search/text 200
        stamp = time.strftime("%H:%M:%S")
        sys.stdout.write(f"[halo] {stamp} {self.command} {self.path} -> {args[1] if len(args) > 1 else '-'}\n")
        sys.stdout.flush()


def build_parser():
    parser = argparse.ArgumentParser(description="halo — local web UI for the NumPy CLIP retrieval engine")
    parser.add_argument("--host", default="127.0.0.1", help="bind address (default: 127.0.0.1)")
    parser.add_argument("--port", type=int, default=8010, help="port (default: 8010)")
    parser.add_argument("--quiet", action="store_true", help="less request logging")
    return parser


def main(argv=None):
    args = build_parser().parse_args(argv)
    if not PROJECT.is_dir():
        print(f"[halo] Cannot find {PROJECT}", file=sys.stderr)
        return 1
    if not INDEX_HTML.is_file():
        print(f"[halo] Warning: {INDEX_HTML.name} not found yet — API still available.", file=sys.stderr)

    print("[halo] Loading OpenCLIP weights and embedding the ten-row gallery…", flush=True)
    try:
        engine = RetrievalEngine()
    except Exception as exc:  # pragma: no cover - startup diagnostics
        traceback.print_exc()
        print(f"[halo] Engine failed to start: {exc}", file=sys.stderr)
        return 1

    handler = HaloHandler
    if args.quiet:
        handler = type("QuietHaloHandler", (HaloHandler,), {"log_message": lambda self, fmt, *a: None})

    try:
        server = ThreadingHTTPServer((args.host, args.port), handler)
    except OSError as exc:
        print(f"[halo] Could not bind {args.host}:{args.port} — {exc}", file=sys.stderr)
        print("[halo] Try another port: python serve_web.py --port 8020", file=sys.stderr)
        return 1
    server.daemon_threads = True
    server.engine = engine  # type: ignore[attr-defined]

    shown_host = "127.0.0.1" if args.host in ("0.0.0.0", "::") else args.host
    print("", flush=True)
    print("  halo · multimodal retrieval", flush=True)
    print(f"  → http://{shown_host}:{args.port}", flush=True)
    print(f"  engine ready in {engine.load_seconds:.2f}s · gallery embedded in {engine.embed_seconds:.2f}s", flush=True)
    print(f"  {len(engine.gallery)} images · {engine.texts.shape[0]} captions · {engine.images.shape[1]}-d shared space", flush=True)
    print("  Press Ctrl+C to stop.", flush=True)
    print("", flush=True)

    try:
        server.serve_forever(poll_interval=0.25)
    except KeyboardInterrupt:
        print("\n[halo] Stopping…", flush=True)
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
