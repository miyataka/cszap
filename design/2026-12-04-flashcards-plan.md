# フラッシュカードページ Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 用語・関連・課題の 3 種類のカードを，カテゴリとユニットで絞り込んで復習できるページを cszap の公開サイトに足す（最初は OS の 13 ユニット）．

**Architecture:** カードはユニットごとの YAML（`flashcards/`）に書く．MkDocs のフックがビルド時に読み込んで検査し，`docs/flashcards.md` の HTML に JSON として埋め込む．ブラウザ側の JS が絞り込み・めくる・記録（localStorage）を受け持つ．

**Tech Stack:** MkDocs 1.6.1 / Material 9.7.7，Python 3.12（標準の `unittest`，PyYAML と Python-Markdown は MkDocs の依存に含まれる），素の JS・CSS．

**Spec:** `design/2026-12-04-flashcards-design.md`

## Global Constraints

- `requirements.txt` は変えない．
- カードの内容は本文に書いてあることだけにする．
- 用語索引・採点記録・弱点ノートは書き換えない．
- `mkdocs build --strict` が通ること．
- 日本語の句読点は既存のサイト本文に合わせて「、」「。」を使う（サイトの文体）．
- localStorage のキーは `cszap.flashcards.v1`．カードのキーは `<unit>/<id>`．

## Review Focus

1. 絞り込みの結果が 0 枚のとき：カードの枠に「該当するカードがありません」と出し，ボタンを押しても壊れない．
2. localStorage が使えない・中身が壊れている（JSON でない）とき：記録なしとして動く．
3. カードが YAML から消えた後に古い記録が残っているとき：無視され，枚数の表示が狂わない．
4. `back` に `<script>` などの HTML が書かれたとき：フックの段階でエスケープされ，そのまま文字として出る．
5. 他のページから instant navigation で来たとき・戻ったとき：キー操作のハンドラが二重に付かない．

---

### Task 1: フック（読み込み・検査・埋め込み）

**Files:**
- Create: `hooks/flashcards.py`
- Create: `tests/test_flashcards_hook.py`
- Create: `flashcards/OS-Memory.yml`（見本として 3 種類を 1 枚ずつ）

**Interfaces:**
- Produces:
  - `class FlashcardError(Exception)`
  - `load_units(cards_dir: Path, docs_dir: Path) -> list[dict]` — ファイル名順．各要素は `{"unit", "category", "title", "cards": [{"key", "id", "kind", "front", "back_html", "ref", "related"}]}`．`key` は `"<unit>/<id>"`，`back_html` は `back` を HTML にしたもの，`ref` はサイト内の相対 URL に直す前の値（例 `OS/OS-Memory.md#paging`）．
  - MkDocs フック `on_page_markdown(markdown, page, config, files)`：`page.file.src_uri == "flashcards.md"` のときだけ，末尾に `<script type="application/json" id="flashcards-data">…</script>` を足す．JSON の `ref` は `OS/OS-Memory/#paging` の形（`use_directory_urls` の既定に合わせ，flashcards ページからの相対で `../OS/OS-Memory/#paging`）にする．
  - `on_serve(server, config, builder)`：`flashcards/` を監視に加える．

- [ ] **Step 1: 失敗するテストを書く**（`python -m unittest tests.test_flashcards_hook -v`）

  一時ディレクトリに YAML と本文の md を置いて次を確かめる．
  - `test_loads_valid_unit`：`key == "OS-Memory/thrashing"`，`back_html` に `<strong>` が入る．
  - `test_duplicate_id_fails`：`FlashcardError`，メッセージにファイル名と `id`．
  - `test_unknown_kind_fails` / `test_unknown_category_fails` / `test_missing_field_fails`．
  - `test_unit_must_match_filename`．
  - `test_ref_file_missing_fails` / `test_ref_anchor_missing_fails`（本文に `{#paging}` も `<a id="paging">` も無い）．
  - `test_ref_anchor_via_a_id_ok`．
  - `test_html_in_back_is_escaped`：`back: "<script>x</script>"` → `back_html` に `<script` が無い．
  - `test_json_embed_is_script_safe`：`front` に `</script>` を含むカードを埋め込んだ結果に，閉じタグが 1 つしか無い．

- [ ] **Step 2: 失敗を確かめる**
- [ ] **Step 3: 実装する**

  - 決まった値：`KINDS = ("term", "relation", "problem")`，`CATEGORIES = ("AL", "OS", "NC", "Joho1", "Joho2")`．
  - 必須：ユニットは `unit, category, title, cards`．カードは `id, kind, front, back, ref`．`related` は任意（文字列のリスト）．
  - `back` は HTML をエスケープしてから Python-Markdown（拡張なし）に通す．
  - 見出しの検査は，対象の md に `{#<anchor>` か `id="<anchor>"` があるかを見る．`#` の無い `ref` はファイルの存在だけ見る．
  - JSON は `json.dumps(..., ensure_ascii=False)` の後 `</` を `<\/` に置き換える．

- [ ] **Step 4: テストが通ることを確かめる**
- [ ] **Step 5: コミット**

### Task 2: ページ・JS・CSS・設定

**Files:**
- Create: `docs/flashcards.md`，`docs/assets/js/flashcards.js`，`docs/assets/css/flashcards.css`
- Modify: `mkdocs.yml`（`hooks`・`extra_css`・`extra_javascript`・`nav` の「用語索引」の次に「フラッシュカード: flashcards.md」）
- Modify: `docs/index.md`（「横断ページ」にカードを 1 枚追加）
- Modify: `.github/workflows/pr-check.yml`，`.github/workflows/deploy.yml`（`paths` に `flashcards/**` と `hooks/**`）．pr-check に `python -m unittest discover -s tests -v` を足す．

**Interfaces:**
- Consumes: `#flashcards-data` の JSON（Task 1）．
- Produces: `docs/flashcards.md` の中の `<div id="flashcards-app"></div>`．JS はこの要素が無いページでは何もしない．

- [ ] **Step 1: ページと設定を書き，`mkdocs build --strict` が通ることを確かめる**
- [ ] **Step 2: JS・CSS を書く**

  - 画面：設計書「ページの動き」のとおり．カテゴリを選ぶとユニットの選択肢がそのカテゴリに絞られる（「すべて」あり）．
  - キー：スペース＝めくる，←＝まだ，→＝覚えた．入力欄・選択欄にフォーカスがあるときは無効．
  - 「まだ／覚えた」は裏を見てからでなくても押せる．押すと次のカードへ進む．
  - 一巡後：「覚えた n 枚・まだ m 枚」と「まだのカードをもう一度」「最初から」．
  - 絞り込みの選択（カテゴリ・ユニット・種類）も同じ localStorage のキーの下に持つ．
  - 色は Material の CSS 変数（`--md-default-bg-color` など）を使い，ライト・ダークに追従させる．
  - Review Focus の 1・2・3・5 をここで満たす．

- [ ] **Step 3: ブラウザで確かめる**

  `mkdocs build` した `site/` を静的サーバーで開き，Playwright で次を確かめる：めくる／覚えた・まだで進む／再読み込み後に記録が残る／0 枚の絞り込み／壊れた localStorage／ホームから遷移して往復した後にスペースキーが 1 回分だけ効く／ライト・ダーク・幅 375px の画面写真．

- [ ] **Step 4: コミット**

### Task 3: OS 13 ユニットのカード

**Files:**
- Create / Modify: `flashcards/OS-<Unit>.yml` × 13（Purpose, Principles, Concurrency, Protection, Scheduling, Process, Memory, Devices, Files, Advanced-Files, Virtualization, Real-time, Faults）

- [ ] **Step 1: ユニットごとに本文を読んでカードを書く**

  - 枚数：用語 8〜12，関連 3〜5，課題 3〜5．
  - 用語は本文の太字と用語索引の語から．表は「日本語 (English)」．裏は一〜二文．
  - 関連は「全体像」と節をまたぐ参照から．表は「A と B の関係は？」のような問い．
  - 課題は本文に原因と対策があるものだけ．表は起きている状況，裏は「**原因**：…」「**対応**：…」．
  - `ref` は必ずその内容が書かれている節．

- [ ] **Step 2: `mkdocs build --strict` と unittest が通ることを確かめる**
- [ ] **Step 3: 本文との突き合わせ（codex と Claude のレビューアを並行）を行い，指摘を直す**
- [ ] **Step 4: コミット**

### Task 4: 仕上げ

- [ ] **Step 1: ブランチ全体のレビュー（codex と Claude を並行）**
- [ ] **Step 2: 指摘を直し，ビルド・テスト・ブラウザ確認をやり直す**
- [ ] **Step 3: push して draft の PR を作る**
