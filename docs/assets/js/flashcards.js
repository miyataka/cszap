// フラッシュカード。
// カードの中身は hooks/flashcards.py がビルド時に #flashcards-data の data-cards 属性へ JSON で埋め込む。
// ここは絞り込み・めくる・「覚えた／まだ」の記録(localStorage)だけを受け持つ。
//
// Material for MkDocs の navigation.instant 対応:
//   - extra_javascript で全ページに読み込まれ、document$.subscribe() で毎ページ初期化する。
//   - #flashcards-app が無いページでは何もしない。
//   - キー操作のハンドラは一度だけ document に付け、いま表示中のアプリ(current)へ渡す。

(function () {
  const STORE_KEY = "cszap.flashcards.v1";
  const KINDS = [
    ["term", "用語"],
    ["relation", "関連"],
    ["problem", "課題"],
  ];
  const KIND_LABEL = Object.fromEntries(KINDS);
  const CATEGORY_LABEL = {
    AL: "Algorithmic Foundations (AL)",
    OS: "Operating Systems (OS)",
    NC: "Networking and Communication (NC)",
    Joho1: "情報I",
    Joho2: "情報II",
  };

  let current = null; // 表示中のアプリ。ページを離れたら null

  // --- 記録 -----------------------------------------------------------------
  function isRecord(v) {
    return !!v && typeof v === "object" && !Array.isArray(v);
  }

  function loadStore() {
    const empty = { marks: {}, filter: {} };
    try {
      const raw = JSON.parse(localStorage.getItem(STORE_KEY));
      if (!isRecord(raw)) return empty;
      return {
        marks: isRecord(raw.marks) ? raw.marks : {},
        filter: isRecord(raw.filter) ? raw.filter : {},
      };
    } catch (e) {
      return empty; // 使えない・壊れているときは記録なしで動く
    }
  }

  // 別のタブで付けた記録を消さないよう、保存の直前に読み直して update を重ねる。
  function saveStore(store, update) {
    try {
      const marks = update(loadStore().marks);
      localStorage.setItem(STORE_KEY, JSON.stringify({ marks, filter: store.filter }));
      store.marks = marks; // 保存できたときだけ差し替える（できない環境ではこのタブの記録を保つ）
    } catch (e) {
      /* 保存できなくても復習は続けられる */
    }
  }

  // --- 小道具 ---------------------------------------------------------------
  function el(tag, attrs, children) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs || {})) {
      if (k === "text") node.textContent = v;
      else if (k === "html") node.innerHTML = v;
      else node.setAttribute(k, v);
    }
    for (const c of children || []) node.appendChild(c);
    return node;
  }

  function shuffled(list) {
    const a = list.slice();
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(Math.random() * (i + 1));
      [a[i], a[j]] = [a[j], a[i]];
    }
    return a;
  }

  // --- アプリ本体 -----------------------------------------------------------
  function createApp(root, units) {
    const store = loadStore();
    const allCards = [];
    for (const u of units) {
      for (const c of u.cards) allCards.push(Object.assign({ unit: u.unit, category: u.category }, c));
    }
    const categories = [...new Set(units.map((u) => u.category))];

    // 絞り込み（保存してあった値が今のデータに無ければ「すべて」に戻す）
    const f = store.filter;
    const filter = {
      category: categories.includes(f.category) ? f.category : "",
      unit: units.some((u) => u.unit === f.unit) ? f.unit : "",
      kinds: Array.isArray(f.kinds) ? f.kinds.filter((k) => k in KIND_LABEL) : KINDS.map((k) => k[0]),
      pending: !!f.pending,
      shuffle: !!f.shuffle,
    };

    let deck = [];
    let pos = 0;
    let flipped = false;
    let round = { known: 0, again: 0 };

    // --- 画面の骨組み ---
    const selCategory = el("select", { id: "fc-category" });
    const selUnit = el("select", { id: "fc-unit" });
    const kindBoxes = KINDS.map(([kind, label]) => {
      const box = el("input", { type: "checkbox", value: kind });
      box.checked = filter.kinds.includes(kind);
      return [box, el("label", { class: "fc-check fc-kind-" + kind }, [box, el("span", { text: label })])];
    });
    const boxPending = el("input", { type: "checkbox" });
    boxPending.checked = filter.pending;
    const boxShuffle = el("input", { type: "checkbox" });
    boxShuffle.checked = filter.shuffle;

    const controls = el("div", { class: "fc-controls" }, [
      el("label", { class: "fc-field" }, [el("span", { text: "カテゴリ" }), selCategory]),
      el("label", { class: "fc-field" }, [el("span", { text: "ユニット" }), selUnit]),
      el("div", { class: "fc-checks", role: "group", "aria-label": "カードの種類" }, kindBoxes.map((k) => k[1])),
      el("div", { class: "fc-checks" }, [
        el("label", { class: "fc-check" }, [boxPending, el("span", { text: "覚えていないカードだけ" })]),
        el("label", { class: "fc-check" }, [boxShuffle, el("span", { text: "シャッフル" })]),
      ]),
    ]);

    const stage = el("div", { class: "fc-stage" });
    const btnAgain = el("button", { type: "button", class: "fc-btn fc-again", text: "← まだ" });
    const btnFlip = el("button", { type: "button", class: "fc-btn fc-flip", text: "めくる" });
    const btnKnown = el("button", { type: "button", class: "fc-btn fc-known", text: "覚えた →" });
    const actions = el("div", { class: "fc-actions" }, [btnAgain, btnFlip, btnKnown]);
    const progress = el("div", { class: "fc-progress", "aria-live": "polite" });
    const btnReset = el("button", { type: "button", class: "fc-link", text: "記録を消す" });
    const footer = el("div", { class: "fc-footer" }, [
      el("span", { class: "fc-hint", text: "スペース: めくる　←: まだ　→: 覚えた" }),
      btnReset,
    ]);

    root.textContent = "";
    root.append(controls, stage, actions, progress, footer);

    // --- 絞り込み ---
    function fillCategory() {
      selCategory.textContent = "";
      selCategory.appendChild(el("option", { value: "", text: "すべて" }));
      for (const c of categories) selCategory.appendChild(el("option", { value: c, text: CATEGORY_LABEL[c] || c }));
      selCategory.value = filter.category;
    }

    function fillUnit() {
      const list = units.filter((u) => !filter.category || u.category === filter.category);
      if (!list.some((u) => u.unit === filter.unit)) filter.unit = "";
      selUnit.textContent = "";
      selUnit.appendChild(el("option", { value: "", text: "すべて" }));
      for (const u of list) selUnit.appendChild(el("option", { value: u.unit, text: u.unit + "（" + u.title + "）" }));
      selUnit.value = filter.unit;
    }

    function matching() {
      return allCards.filter(
        (c) =>
          (!filter.category || c.category === filter.category) &&
          (!filter.unit || c.unit === filter.unit) &&
          filter.kinds.includes(c.kind)
      );
    }

    function buildDeck(onlyKeys) {
      let list = matching();
      if (onlyKeys) list = list.filter((c) => onlyKeys.has(c.key));
      else if (filter.pending) list = list.filter((c) => store.marks[c.key] !== "known");
      deck = filter.shuffle ? shuffled(list) : list;
      pos = 0;
      flipped = false;
      round = { known: 0, again: 0, againKeys: new Set() };
      render();
    }

    function onFilterChange() {
      filter.category = selCategory.value;
      filter.unit = selUnit.value;
      fillUnit(); // カテゴリが変わったらユニットの選択肢を絞り直す（外れた選択は「すべて」へ）
      filter.kinds = kindBoxes.filter((k) => k[0].checked).map((k) => k[0].value);
      filter.pending = boxPending.checked;
      filter.shuffle = boxShuffle.checked;
      store.filter = filter;
      saveStore(store, (marks) => marks);
      buildDeck();
    }

    // --- 描画 ---
    function renderProgress() {
      const all = matching();
      const known = all.filter((c) => store.marks[c.key] === "known").length;
      const where = deck.length && pos < deck.length ? pos + 1 + " / " + deck.length + " 枚　" : "";
      progress.textContent = where + "覚えた " + known + " / " + all.length + " 枚";
    }

    function renderCard(card) {
      const head = el("div", { class: "fc-card-head" }, [
        el("span", { class: "fc-badge", text: KIND_LABEL[card.kind] }),
        el("span", { class: "fc-unit", text: card.unit }),
      ]);
      const mark = store.marks[card.key];
      if (mark) head.appendChild(el("span", { class: "fc-mark fc-mark-" + mark, text: mark === "known" ? "覚えた" : "まだ" }));

      const body = [head, el("div", { class: "fc-front", text: card.front })];
      if (flipped) {
        body.push(el("div", { class: "fc-back", html: card.back_html }));
        const meta = el("div", { class: "fc-meta" });
        if (card.related.length) {
          const chips = card.related.map((r) => el("span", { class: "fc-chip", text: r }));
          meta.appendChild(el("div", { class: "fc-related" }, [el("span", { text: "関連語: " })].concat(chips)));
        }
        meta.appendChild(el("a", { class: "fc-ref", href: card.ref, text: "本文で確認" }));
        body.push(meta);
      } else {
        body.push(el("div", { class: "fc-tap", text: "クリックでめくる" }));
      }
      const node = el("div", { class: "fc-card fc-kind-" + card.kind + (flipped ? " is-flipped" : ""), tabindex: "0", role: "button", "aria-label": "カードをめくる" }, body);
      node.addEventListener("click", (e) => {
        if (e.target.closest("a")) return; // 「本文で確認」はそのまま遷移させる
        flip();
      });
      return node;
    }

    function renderDone() {
      const againKeys = round.againKeys;
      const retry = el("button", { type: "button", class: "fc-btn", text: "まだのカードをもう一度" });
      retry.addEventListener("click", () => buildDeck(againKeys));
      const restart = el("button", { type: "button", class: "fc-btn", text: "最初から" });
      restart.addEventListener("click", () => buildDeck());
      return el("div", { class: "fc-card fc-done" }, [
        el("div", { class: "fc-front", text: "一巡しました" }),
        el("div", { class: "fc-back", text: "覚えた " + round.known + " 枚・まだ " + round.again + " 枚" }),
        el("div", { class: "fc-actions" }, againKeys.size ? [retry, restart] : [restart]),
      ]);
    }

    function render() {
      stage.textContent = "";
      const empty = deck.length === 0;
      const done = !empty && pos >= deck.length;
      if (empty) {
        stage.appendChild(el("div", { class: "fc-card fc-empty" }, [el("div", { class: "fc-front", text: "該当するカードがありません" })]));
      } else if (done) {
        stage.appendChild(renderDone());
      } else {
        stage.appendChild(renderCard(deck[pos]));
      }
      for (const b of [btnAgain, btnFlip, btnKnown]) b.disabled = empty || done;
      btnFlip.textContent = flipped ? "表に戻す" : "めくる";
      renderProgress();
    }

    // --- 操作 ---
    function active() {
      return deck.length > 0 && pos < deck.length;
    }

    function flip() {
      if (!active()) return false;
      const hadFocus = stage.contains(document.activeElement);
      flipped = !flipped;
      render();
      if (hadFocus) stage.querySelector(".fc-card").focus(); // 作り直してもフォーカスを保つ
      return true;
    }

    function mark(value) {
      if (!active()) return false;
      const card = deck[pos];
      store.marks[card.key] = value; // 保存できない環境でも、このタブの中では記録を持つ
      saveStore(store, (marks) => Object.assign(marks, { [card.key]: value }));
      round[value] += 1;
      if (value === "again") round.againKeys.add(card.key);
      pos += 1;
      flipped = false;
      render();
      return true;
    }

    selCategory.addEventListener("change", onFilterChange);
    selUnit.addEventListener("change", onFilterChange);
    for (const [box] of kindBoxes) box.addEventListener("change", onFilterChange);
    boxPending.addEventListener("change", onFilterChange);
    boxShuffle.addEventListener("change", onFilterChange);
    btnFlip.addEventListener("click", flip);
    btnAgain.addEventListener("click", () => mark("again"));
    btnKnown.addEventListener("click", () => mark("known"));
    btnReset.addEventListener("click", () => {
      if (!window.confirm("「覚えた／まだ」の記録をすべて消します。よろしいですか？")) return;
      store.marks = {};
      saveStore(store, () => ({}));
      buildDeck();
    });

    fillCategory();
    fillUnit();
    buildDeck();

    return { root, flip, mark };
  }

  // --- キー操作（一度だけ登録） ---------------------------------------------
  document.addEventListener("keydown", (e) => {
    if (!current || !document.body.contains(current.root)) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    const t = e.target;
    if (t && t.closest) {
      if (t.closest("input, select, textarea, a, [contenteditable]")) return;
      // アプリの外のボタンはそのボタンの動作に任せる。アプリの中のボタンは、
      // フォーカスが残っていてもキーの意味（スペース＝めくる）を変えない。
      if (t.closest("button") && !current.root.contains(t)) return;
    }
    let handled;
    if (e.key === " ") handled = current.flip();
    else if (e.key === "Enter" && t && t.classList && t.classList.contains("fc-card")) handled = current.flip();
    else if (e.repeat) return; // 長押しで何枚も採点しない
    else if (e.key === "ArrowLeft") handled = current.mark("again");
    else if (e.key === "ArrowRight") handled = current.mark("known");
    if (handled) e.preventDefault(); // 何もしなかったときはスクロールなど既定の動作を残す
  });

  function init() {
    current = null;
    const root = document.getElementById("flashcards-app");
    const data = document.getElementById("flashcards-data");
    if (!root || !data) return;
    let units;
    try {
      units = JSON.parse(data.dataset.cards);
    } catch (e) {
      root.textContent = "カードのデータを読み込めませんでした。";
      return;
    }
    current = createApp(root, units);
  }

  // Material の instant navigation 対応。document$ が無い環境では DOMContentLoaded。
  if (typeof document$ !== "undefined" && document$.subscribe) {
    document$.subscribe(init);
  } else {
    document.addEventListener("DOMContentLoaded", init);
  }
})();
