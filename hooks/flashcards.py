"""MkDocs hook: フラッシュカードの YAML を読み、検査し、flashcards.md に JSON として埋め込む。

カードの中身はリポジトリ直下の flashcards/<unit>.yml に、ユニットごとに 1 ファイルで置く。
ビルド時にここで読み込み、docs/flashcards.md の HTML の末尾へ
<script type="application/json" id="flashcards-data"> として足す。
描画は docs/assets/js/flashcards.js が受け持つ。

YAML に不備（id の重複、存在しない参照先など）があればビルドを止める。
"""

import html
import json
import re
from pathlib import Path

import markdown as md
import yaml
from mkdocs.exceptions import PluginError

KINDS = ("term", "relation", "problem")
CATEGORIES = ("AL", "OS", "NC", "Joho1", "Joho2")
PAGE = "flashcards.md"
CARDS_DIRNAME = "flashcards"

_UNIT_FIELDS = ("unit", "category", "title", "cards")
_CARD_FIELDS = ("id", "kind", "front", "back", "ref")


class FlashcardError(PluginError):
    """カードの YAML に不備があるときに送出する。"""


def _require_text(value, where, field):
    if not isinstance(value, str) or not value.strip():
        raise FlashcardError(f"{where}: {field} は空でない文字列で書く")
    return value.strip()


def _has_anchor(text, anchor):
    a = re.escape(anchor)
    return bool(re.search(r"\{#" + a + r"[\s}]", text) or re.search(r'id="' + a + '"', text))


def _check_ref(ref, docs_dir, where):
    path, _, anchor = ref.partition("#")
    target = docs_dir / path
    if not path.endswith(".md") or not target.is_file():
        raise FlashcardError(f"{where}: ref のファイルが docs に無い: {path}")
    if anchor and not _has_anchor(target.read_text(encoding="utf-8"), anchor):
        raise FlashcardError(f"{where}: ref の見出し #{anchor} が {path} に無い")


def _render_back(text):
    # 生の HTML は通さない。エスケープしてから Markdown に通す。
    return md.markdown(html.escape(text, quote=False))


def _load_unit(path, docs_dir):
    name = path.name
    try:
        data = yaml.safe_load(path.read_text(encoding="utf-8"))
    except yaml.YAMLError as e:
        raise FlashcardError(f"{name}: YAML として読めない: {e}") from e
    if not isinstance(data, dict):
        raise FlashcardError(f"{name}: 最上位はマッピングで書く")
    for field in _UNIT_FIELDS:
        if field not in data:
            raise FlashcardError(f"{name}: {field} が無い")
    unit = _require_text(data["unit"], name, "unit")
    if unit != path.stem:
        raise FlashcardError(f"{name}: unit ({unit}) をファイル名と一致させる")
    if data["category"] not in CATEGORIES:
        raise FlashcardError(f"{name}: category は {', '.join(CATEGORIES)} のどれか: {data['category']}")
    if not isinstance(data["cards"], list) or not data["cards"]:
        raise FlashcardError(f"{name}: cards は 1 枚以上のリストで書く")

    cards, seen = [], set()
    for i, raw in enumerate(data["cards"], 1):
        if not isinstance(raw, dict):
            raise FlashcardError(f"{name}: {i} 枚目がマッピングでない")
        where = f"{name} の {i} 枚目 (id={raw.get('id', '?')})"
        for field in _CARD_FIELDS:
            if field not in raw:
                raise FlashcardError(f"{where}: {field} が無い")
        cid = _require_text(raw["id"], where, "id")
        if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", cid):
            raise FlashcardError(f"{where}: id は英小文字・数字・ハイフンで書く")
        if cid in seen:
            raise FlashcardError(f"{where}: id が重複している")
        seen.add(cid)
        if raw["kind"] not in KINDS:
            raise FlashcardError(f"{where}: kind は {', '.join(KINDS)} のどれか: {raw['kind']}")
        ref = _require_text(raw["ref"], where, "ref")
        _check_ref(ref, docs_dir, where)
        related = raw.get("related") or []
        if not isinstance(related, list) or not all(isinstance(r, str) for r in related):
            raise FlashcardError(f"{where}: related は文字列のリストで書く")
        cards.append(
            {
                "key": f"{unit}/{cid}",
                "id": cid,
                "kind": raw["kind"],
                "front": _require_text(raw["front"], where, "front"),
                "back_html": _render_back(_require_text(raw["back"], where, "back")),
                "ref": ref,
                "related": related,
            }
        )
    return {
        "unit": unit,
        "category": data["category"],
        "title": _require_text(data["title"], name, "title"),
        "cards": cards,
    }


def load_units(cards_dir, docs_dir):
    """cards_dir の *.yml をファイル名順に読み、検査済みのユニットのリストを返す。"""
    cards_dir, docs_dir = Path(cards_dir), Path(docs_dir)
    return [_load_unit(p, docs_dir) for p in sorted(cards_dir.glob("*.yml"))]


def embed_script(units):
    """ユニットのリストを、HTML に安全に埋め込める <script> にする。"""
    payload = json.dumps(units, ensure_ascii=False).replace("</", "<\\/")
    return f'<script type="application/json" id="flashcards-data">{payload}</script>'


def _cards_dir(config):
    return Path(config["config_file_path"]).parent / CARDS_DIRNAME


def on_page_content(html_content, page, config, files):
    if page.file.src_uri != PAGE:
        return html_content
    units = load_units(_cards_dir(config), config["docs_dir"])
    for unit in units:
        for card in unit["cards"]:
            path, _, anchor = card["ref"].partition("#")
            url = files.get_file_from_path(path).url_relative_to(page.file)
            card["ref"] = url + ("#" + anchor if anchor else "")
    return html_content + "\n" + embed_script(units)


def on_serve(server, config, builder):
    server.watch(str(_cards_dir(config)))
    return server
