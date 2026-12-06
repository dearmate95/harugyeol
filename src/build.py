"""Build 하루결.html with its artwork, reference photos, styles and scripts embedded."""

import base64
import json
from pathlib import Path


SOURCE = Path(__file__).resolve().parent
ASSETS = SOURCE / "assets"
OUTPUT = SOURCE.parent / "하루결.html"


def jpeg_url(name):
    payload = base64.b64encode((ASSETS / name).read_bytes()).decode("ascii")
    return "data:image/jpeg;base64," + payload


def read(name):
    return (SOURCE / name).read_text(encoding="utf-8-sig")


def manifest_validator():
    # The standalone page and the API use the same schema, without a browser module fetch.
    module = (SOURCE.parent / "netlify" / "lib" / "account-manifest.mjs").read_text(encoding="utf-8")
    body = "\n".join(line.removeprefix("export ") for line in module.splitlines())
    return "(() => {\n" + body + "\nwindow.validAccountManifest = validManifest;\n})();"


def build():
    styles = [read(name) for name in ("diary.css", "weekly.css", "references.css", "reflection-prompt.css", "app-settings.css", "record-search.css")]
    styles.append(':root{--cover-image:url("' + jpeg_url("journal-cover.jpg") + '")}')
    topics = ("3b", "reflection", "patterns", "lab", "questions", "evidence", "daily-ai", "longterm")
    photos = [jpeg_url(f"lecture-{topic}.jpg") for topic in topics]
    scripts = ["window.lectureImages = " + json.dumps(photos) + ";", manifest_validator()]
    scripts.extend(read(name) for name in (
        "account-baseline.js", "account-storage.js", "account-merge.js",
        "diary-data.js", "icons.js", "reflection-prompt.js", "weekly.js", "photo-library.js", "references.js",
        "account-sync.js", "diary.js", "diary-workbook.js", "diary-sheet-layout.js", "diary-export.js",
        "xlsx-reader.js", "diary-import-data.js", "diary-import.js", "app-settings.js", "account-ui.js", "diary-import-ui.js",
        "record-search.js", "record-search-ui.js",
    ))
    html = read("diary.template.html").replace("/* DIARY_STYLES */", "\n".join(styles))
    html = html.replace("<!-- DIARY_SCRIPTS -->", "\n".join("<script>\n" + js + "\n</script>" for js in scripts))
    OUTPUT.write_text(html, encoding="utf-8")
    print(OUTPUT)


if __name__ == "__main__":
    build()
