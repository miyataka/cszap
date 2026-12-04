"""hooks/flashcards.py のテスト。 実行: python -m unittest discover -s tests -v"""

import json
import sys
import tempfile
import textwrap
import unittest
from html.parser import HTMLParser
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "hooks"))

import flashcards as fc  # noqa: E402

DOC = """# OS-Memory

## 4. ページング {#paging}

<a id="q1"></a>

## 見出しに id なし
"""

VALID = """
unit: OS-Memory
category: OS
title: メモリ管理
cards:
  - id: thrashing
    kind: term
    front: スラッシング (thrashing)
    back: "**ページ入れ替えばかり**で仕事が進まない状態。"
    ref: OS/OS-Memory.md#paging
    related: [ワーキングセット]
"""


class HookTest(unittest.TestCase):
    def setUp(self):
        self._tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self._tmp.cleanup)
        root = Path(self._tmp.name)
        self.cards = root / "flashcards"
        self.docs = root / "docs"
        self.cards.mkdir()
        (self.docs / "OS").mkdir(parents=True)
        (self.docs / "OS" / "OS-Memory.md").write_text(DOC, encoding="utf-8")

    def write(self, text, name="OS-Memory.yml"):
        (self.cards / name).write_text(textwrap.dedent(text), encoding="utf-8")

    def load(self):
        return fc.load_units(self.cards, self.docs)

    def assert_fails(self, text, *fragments, name="OS-Memory.yml"):
        self.write(text, name)
        with self.assertRaises(fc.FlashcardError) as cm:
            self.load()
        for fragment in fragments:
            self.assertIn(fragment, str(cm.exception))

    def test_loads_valid_unit(self):
        self.write(VALID)
        (unit,) = self.load()
        self.assertEqual((unit["unit"], unit["category"], unit["title"]), ("OS-Memory", "OS", "メモリ管理"))
        (card,) = unit["cards"]
        self.assertEqual(card["key"], "OS-Memory/thrashing")
        self.assertEqual(card["kind"], "term")
        self.assertIn("<strong>ページ入れ替えばかり</strong>", card["back_html"])
        self.assertEqual(card["ref"], "OS/OS-Memory.md#paging")
        self.assertEqual(card["related"], ["ワーキングセット"])

    def test_related_is_optional(self):
        self.write(VALID.replace("    related: [ワーキングセット]\n", ""))
        self.assertEqual(self.load()[0]["cards"][0]["related"], [])

    def test_related_must_be_list(self):
        self.assert_fails(VALID.replace("related: [ワーキングセット]", "related: false"), "related")

    def test_duplicate_id_fails(self):
        dup = VALID + VALID.split("cards:\n")[1]
        self.assert_fails(dup, "OS-Memory.yml", "thrashing", "重複")

    def test_unknown_kind_fails(self):
        self.assert_fails(VALID.replace("kind: term", "kind: quiz"), "kind", "quiz")

    def test_unknown_category_fails(self):
        self.assert_fails(VALID.replace("category: OS", "category: DB"), "category", "DB")

    def test_missing_field_fails(self):
        self.assert_fails(VALID.replace("    front: スラッシング (thrashing)\n", ""), "front")

    def test_unit_must_match_filename(self):
        self.assert_fails(VALID, "ファイル名", name="OS-Files.yml")

    def test_ref_file_missing_fails(self):
        self.assert_fails(VALID.replace("OS/OS-Memory.md", "OS/OS-Nope.md"), "OS/OS-Nope.md")

    def test_ref_anchor_missing_fails(self):
        self.assert_fails(VALID.replace("#paging", "#pag"), "#pag")

    def test_ref_anchor_via_a_id_ok(self):
        self.write(VALID.replace("#paging", "#q1"))
        self.assertEqual(self.load()[0]["cards"][0]["ref"], "OS/OS-Memory.md#q1")

    def test_ref_without_anchor_ok(self):
        self.write(VALID.replace("#paging", ""))
        self.assertEqual(self.load()[0]["cards"][0]["ref"], "OS/OS-Memory.md")

    def test_html_in_back_is_escaped(self):
        self.write(VALID.replace('"**ページ入れ替えばかり**で仕事が進まない状態。"', '"<script>x</script> <img src=x onerror=y>"'))
        back = self.load()[0]["cards"][0]["back_html"]
        self.assertNotIn("<script", back)
        self.assertNotIn("<img", back)

    def test_code_span_keeps_angle_brackets(self):
        self.write(VALID.replace('"**ページ入れ替えばかり**で仕事が進まない状態。"', '"`a < b && c > d` と比べる。"'))
        back = self.load()[0]["cards"][0]["back_html"]
        self.assertIn("<code>a &lt; b &amp;&amp; c &gt; d</code>", back)

    def test_link_in_back_fails(self):
        self.assert_fails(VALID.replace('"**ページ入れ替えばかり**で仕事が進まない状態。"', '"[x](javascript:alert(1))"'), "back", "a")

    def test_image_in_back_fails(self):
        self.assert_fails(VALID.replace('"**ページ入れ替えばかり**で仕事が進まない状態。"', '"![x](http://example.com/x.png)"'), "back", "img")

    def test_anchor_check_ignores_other_id_attributes(self):
        doc = self.docs / "OS" / "OS-Memory.md"
        doc.write_text(doc.read_text(encoding="utf-8") + '\n<span data-id="fake"></span>\n', encoding="utf-8")
        self.assert_fails(VALID.replace("#paging", "#fake"), "#fake")

    def test_bad_id_format_fails(self):
        self.assert_fails(VALID.replace("id: thrashing", "id: Thrashing_1"), "id")

    def test_empty_cards_fails(self):
        self.assert_fails(VALID.split("cards:")[0] + "cards: []\n", "cards")

    def test_embed_roundtrips_through_html_parser(self):
        self.write(VALID.replace("スラッシング (thrashing)", "'\"</div><script>&amp;'"))
        units = self.load()
        found = {}

        class P(HTMLParser):
            def handle_starttag(self, tag, attrs):
                found.setdefault("tags", []).append(tag)
                found.update(dict(attrs))

        P().feed(fc.embed_data(units))
        self.assertEqual(found["tags"], ["div"])
        self.assertEqual(found["id"], "flashcards-data")
        self.assertEqual(json.loads(found["data-cards"]), units)

    def test_units_sorted_by_filename(self):
        self.write(VALID)
        (self.docs / "OS" / "OS-Files.md").write_text(DOC, encoding="utf-8")
        self.write(VALID.replace("OS-Memory", "OS-Files"), "OS-Files.yml")
        self.assertEqual([u["unit"] for u in self.load()], ["OS-Files", "OS-Memory"])

    def test_nav_order_follows_nav(self):
        nav = [
            {"ホーム": "index.md"},
            {"OS": [{"OS-Purpose": "OS/OS-Purpose.md"}, {"OS-Memory": [{"本文": "OS/OS-Memory.md"}, {"採点": "OS/OS-Memory-Quiz.md"}]}]},
        ]
        order = fc.nav_order(nav)
        self.assertLess(order["OS-Purpose"], order["OS-Memory"])
        self.assertEqual(fc.nav_order(None), {})


if __name__ == "__main__":
    unittest.main()
