// Draws the pages and reacts to clicks.
// Everything people typed is added as plain text, never as HTML.
(function () {
  "use strict";

  const L = window.BingoLogic;
  const config = window.BINGO_CONFIG || {};
  const main = document.getElementById("main");
  const dialog = document.getElementById("dialog");
  const meButton = document.getElementById("me-button");

  const LIMITS = { text: 140, keywords: 100, name: 20 };
  const HINT = "Be specific enough that everyone will agree whether it happened.";

  const MESSAGES = {
    wrong_code: "That group code is not right.",
    too_many_guesses: "Too many wrong guesses. Please wait 15 minutes and try again.",
    code_not_set: "No group code has been set yet. See step 3 in the setup guide (README).",
    locked: "Predictions are locked and can no longer be changed.",
    bad_name: `Please use a name with 1 to ${LIMITS.name} letters.`,
    name_taken: "This name is already taken. Pick it from the list, or add a different one.",
    game_full: "The game is full. No more players can join.",
    bad_text: `Please write between 3 and ${LIMITS.text} characters.`,
    bad_keywords: `Keywords can have at most ${LIMITS.keywords} characters.`,
    bad_category: "Please choose a category.",
    bad_link: "This is not a valid link. It should start with https://",
    bad_date: "The date must be in 2027 and not in the future.",
    already_checked: "This square is already checked off. Undo that first to change it.",
    no_player: "This player no longer exists. Please pick your name again.",
    no_prediction: "This prediction no longer exists. The page has been refreshed.",
    offline: "The database could not be reached. Check your internet connection and try again.",
    bad_key: "Supabase refused the key in config.js. Please check that it was copied completely.",
    setup_missing: "The database is not set up yet. Run setup.sql in Supabase (README, step 2).",
    secret_key: "config.js contains a SECRET key. Remove it now, then create a new secret key in Supabase, because this one has been public. Only a key that starts with sb_publishable_ belongs in config.js.",
    scan_missing: "The scan-news function was not found in Supabase (README, step 4).",
    scan_refused: "Supabase blocked the scan. Turn off “Verify JWT with legacy secret” for the scan-news function (README, step 4).",
    too_early: "There is nothing to scan yet: only news from January 1, 2027 counts.",
    no_keywords: "No usable search keywords. Please add some.",
    server: "Something went wrong in the database. Please try again.",
  };
  const message = (code) => MESSAGES[code] || MESSAGES.server;

  // ---- Data -----------------------------------------------------------------

  let api;
  let data = null;      // { settings, players, predictions }
  let loadError = null;
  let scan = null;      // the running or finished news scan
  let showAll = false;  // the whole leaderboard, or only the top of it

  const storageKey = config.SUPABASE_URL && config.SUPABASE_PUBLISHABLE_KEY ? "bingo-2027" : "bingo-2027-demo";
  let me = { code: null, playerId: null };
  try { me = { ...me, ...JSON.parse(localStorage.getItem(storageKey)) }; } catch { /* private browsing */ }

  function remember(changes) {
    Object.assign(me, changes);
    try { localStorage.setItem(storageKey, JSON.stringify(me)); } catch { /* private browsing */ }
  }

  const playerById = (id) => data.players.find((p) => p.id === id);
  const myself = () => (me.code && data ? playerById(me.playerId) : undefined);
  const cardOf = (id) => data.predictions.filter((p) => p.player_id === id);
  const locked = () => L.isLocked(api.now(), data.settings.lock_at);
  const squareName = (position) => `Row ${Math.floor(position / 5) + 1}, column ${(position % 5) + 1}`;

  async function refresh() {
    try {
      data = await api.getState();
      loadError = null;
    } catch (error) {
      loadError = error.code || "offline";
      if (data) toast(message(loadError)); // keep showing what we already have
    }
    render();
  }

  // Runs a change in the database, then reloads. Returns the answer.
  async function change(name, input) {
    let answer;
    try {
      answer = await api.call(name, { p_code: me.code, ...input });
    } catch (error) {
      answer = { ok: false, error: error.code || "offline" };
    }
    if (answer.error === "wrong_code") remember({ code: null });
    if (answer.ok || ["locked", "already_checked", "no_prediction", "no_player"].includes(answer.error)) await refresh();
    return answer;
  }

  // ---- Small helpers for building the page ------------------------------------

  function el(tag, props, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(props || {})) {
      if (value === null || value === undefined || value === false) continue;
      if (name.startsWith("on")) node.addEventListener(name.slice(2), value);
      else node.setAttribute(name, value === true ? "" : value);
    }
    node.append(...children.flat().filter((c) => c !== null && c !== undefined && c !== false));
    return node;
  }

  const button = (label, onclick, props) => el("button", { type: "button", onclick, ...props }, label);
  const plural = (n, word) => `${n} ${word}${n === 1 ? "" : "s"}`;

  // A link that people entered. Anything but http(s) is shown as plain text.
  function outsideLink(url, label) {
    const safe = L.safeUrl(url);
    return safe ? el("a", { href: safe, target: "_blank", rel: "noopener noreferrer nofollow" }, label) : el("span", {}, label);
  }

  let toastTimer;
  function toast(text) {
    const box = document.getElementById("toast");
    box.textContent = text;
    box.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => box.classList.remove("show"), 4500);
  }

  // Shows a problem inside a form and makes screen readers announce it.
  function problemBox() {
    const box = el("p", { class: "problem", role: "alert" });
    box.show = (code) => { box.textContent = code ? message(code) : ""; };
    return box;
  }

  // A form that cannot be sent twice while the database is still working.
  function form(onsubmit, ...children) {
    let busy = false;
    return el("form", {
      novalidate: true,
      onsubmit: async (event) => {
        event.preventDefault();
        if (busy) return;
        busy = true;
        event.target.setAttribute("aria-busy", "true");
        try { await onsubmit(event); } finally { busy = false; event.target.removeAttribute("aria-busy"); }
      },
    }, ...children);
  }

  // ---- Dialogs ----------------------------------------------------------------

  let returnFocus = null;

  function openDialog(title, content, { careful = false } = {}) {
    if (!dialog.open) returnFocus = document.activeElement?.dataset?.key || null;
    dialog.dataset.careful = careful; // do not lose typed text by tapping beside the box
    dialog.replaceChildren(
      el("div", { class: "dialog-head" },
        el("h2", { id: "dialog-title", tabindex: "-1" }, title),
        button("×", closeDialog, { class: "close", "aria-label": "Close" })),
      el("div", { class: "dialog-body" }, ...content));
    if (!dialog.open) dialog.showModal();
    (dialog.querySelector("[autofocus]") || dialog.querySelector("#dialog-title")).focus();
  }

  function closeDialog() { if (dialog.open) dialog.close(); }

  dialog.addEventListener("close", () => {
    if (returnFocus) document.querySelector(`[data-key="${CSS.escape(returnFocus)}"]`)?.focus();
  });
  dialog.addEventListener("click", (event) => {
    if (event.target === dialog && dialog.dataset.careful !== "true") closeDialog();
  });

  function confirmDialog(title, text, yes, action) {
    const problem = problemBox();
    openDialog(title, [
      el("p", {}, text), problem,
      el("div", { class: "actions" },
        button(yes, async (event) => {
          event.target.disabled = true;
          const error = await action();
          if (error) { problem.show(error); event.target.disabled = false; } else closeDialog();
        }, { class: "primary" }),
        button("Cancel", closeDialog, { autofocus: true })),
    ]);
  }

  // ---- Joining: group code first, then a name -----------------------------------

  // Runs "next" once we know the group code and who is playing.
  function withPlayer(next) {
    if (myself()) next();
    else if (me.code) chooseName(next);
    else askCode(next);
  }

  function askCode(next, notice) {
    const problem = problemBox();
    if (notice) problem.show(notice);
    const input = el("input", { id: "code", type: "text", autocomplete: "off", autocapitalize: "none", spellcheck: "false", autofocus: true, required: true });
    openDialog("Enter the group code", [
      form(async () => {
        const code = input.value.trim();
        if (!code) return problem.show("wrong_code");
        let answer;
        try { answer = await api.call("check_group_code", { p_code: code }); } catch (error) { answer = { error: error.code || "offline" }; }
        if (!answer.ok) { input.select(); return problem.show(answer.error); }
        remember({ code });
        withPlayer(next);
      },
      el("p", {}, api.demo ? "This is the demo. The code is: demo" : "Ask your group for the code. You only need it to change something, not to look around."),
      el("label", { for: "code" }, "Group code"), input, problem,
      el("div", { class: "actions" }, el("button", { type: "submit", class: "primary" }, "Continue"))),
    ]);
  }

  function chooseName(next) {
    const pick = (id) => { remember({ playerId: id }); closeDialog(); render(); next?.(); };
    const problem = problemBox();
    const input = el("input", { id: "name", type: "text", maxlength: LIMITS.name, autocomplete: "off" });
    const full = data.players.length >= data.settings.max_players;
    const content = [];
    if (data.players.length) {
      content.push(el("p", {}, "Pick your name:"),
        el("div", { class: "names" }, [...data.players].sort((a, b) => a.name.localeCompare(b.name)).map((p) => button(p.name, () => pick(p.id)))));
    }
    if (locked()) content.push(el("p", { class: "quiet" }, "New players can no longer join, because the predictions are locked."));
    else if (full) content.push(el("p", { class: "quiet" }, message("game_full")));
    else {
      content.push(form(async () => {
        const answer = await change("add_player", { p_name: input.value });
        if (answer.ok) pick(answer.player_id);
        else if (answer.error === "wrong_code") askCode(next, "wrong_code");
        else problem.show(answer.error);
      },
      el("label", { for: "name" }, data.players.length ? "Or add a new name" : "Your first name or nickname"), input, problem,
      el("div", { class: "actions" }, el("button", { type: "submit", class: "primary" }, "Add me"))));
    }
    openDialog("Who are you?", content);
  }

  function showMe() {
    if (!data) return;
    const player = myself();
    if (!player) return withPlayer(() => toast(`Hello, ${myself().name}!`));
    openDialog(`You are ${player.name}`, [
      el("p", {}, "This device remembers your name and the group code."),
      el("div", { class: "actions" },
        button("My card", () => { closeDialog(); location.hash = `#/card/${player.id}`; }, { class: "primary" }),
        button("Switch name", () => chooseName(() => toast(`Hello, ${myself().name}!`))),
        button("Forget me on this device", () => { remember({ code: null, playerId: null }); closeDialog(); render(); })),
    ]);
  }

  // When a change fails: ask for the code again if needed, otherwise show why.
  function handleProblem(error, retry, problem) {
    if (error === "wrong_code") askCode(retry, "wrong_code");
    else if (problem) problem.show(error);
    else toast(message(error));
  }

  function showHelp() {
    const { settings } = data || {};
    openDialog("How it works", [
      el("ol", { class: "help" },
        el("li", {}, "Everyone fills a card with 24 predictions for 2027. The centre square is free."),
        settings && el("li", {}, `Cards lock at the end of ${L.lastOpenDay(settings.lock_at)}, New York time.`),
        settings && settings.shuffled_at !== undefined && el("li", {}, "Right after that, every card is shuffled once. So it does not help to put likely predictions in a line."),
        el("li", {}, "When a prediction comes true, anyone in the group can check it off, on any card."),
        el("li", {}, "Five in a row, column or diagonal is a bingo. More lines win. If lines are equal, more squares win."),
        el("li", {}, "“First bingo” goes to the card whose line was checked off first."),
        el("li", {}, "“Scan news” looks for possible headlines. You always decide yourself whether something counts.")),
      el("p", { class: "quiet" }, "Anyone with the link can look. Changing something needs the group code."),
    ]);
  }

  // ---- Page 1: all cards and the leaderboard --------------------------------------

  function homePage() {
    const rows = L.leaderboard(data.players, data.predictions);
    const first = L.firstBingo(rows);
    const player = myself();
    const open = !locked();
    // A long leaderboard starts with the top 10, plus the visitor's own row.
    const short = rows.length > 12 && !showAll;
    const shown = short ? rows.filter((row, i) => i < 10 || row.player.id === player?.id) : rows;

    return [
      el("h1", { class: "hidden" }, "Bingo 2027"),
      lockNotice(),
      open && el("div", { class: "actions center" },
        button(player ? `Fill in my card (${cardOf(player.id).length} of 24)` : "Join and fill in a card",
          () => withPlayer(() => { location.hash = "#/edit"; }), { class: "primary", "data-key": "start" })),
      !rows.length && el("p", { class: "center quiet" }, "No players yet. Be the first to join!"),
      rows.length > 0 && el("section", { "aria-labelledby": "board-title" },
        el("h2", { id: "board-title" }, "Leaderboard"),
        el("table", { class: "board" },
          el("thead", {}, el("tr", {},
            el("th", { scope: "col" }, "#"), el("th", { scope: "col" }, "Player"),
            el("th", { scope: "col", class: "number" }, "Lines"), el("th", { scope: "col", class: "number" }, "Squares"))),
          el("tbody", {}, shown.map((row) => el("tr", {},
            el("td", {}, String(row.rank)),
            el("th", { scope: "row" }, el("a", { href: `#/card/${row.player.id}` }, row.player.name),
              first === row && el("span", { class: "tag" }, "★ First bingo")),
            el("td", { class: "number" }, String(row.stats.lines.length)),
            el("td", { class: "number" }, String(row.stats.checked)))))),
        short && el("div", { class: "actions center" },
          button(`Show all ${rows.length} players`, () => {
            showAll = true;
            render();
            main.querySelectorAll(".board tbody a")[10]?.focus({ preventScroll: true });
          }, { "data-key": "show-all" })),
        el("p", { class: "center quiet" }, first
          ? `★ First bingo: ${first.player.name}, ${L.formatMoment(first.stats.firstBingoAt)}`
          : "No bingo yet.")),
      rows.length > 0 && el("section", { "aria-labelledby": "cards-title" },
        el("h2", { id: "cards-title" }, "Cards"),
        el("div", { class: "cards" }, rows.map((row) => miniCard(row, open)))),
    ];
  }

  function lockNotice() {
    const { lock_at, shuffled_at } = data.settings;
    const canShuffle = shuffled_at !== undefined; // false until the newest setup.sql was run
    if (locked()) {
      return el("p", { class: "center quiet" }, `Predictions were locked at the end of ${L.lastOpenDay(lock_at)}. `,
        L.isShuffled(data.settings) ? "Then every card was shuffled once."
          : canShuffle && "The final shuffle is still to come. Please reload the page.");
    }
    const days = Math.ceil((Date.parse(lock_at) - api.now().getTime()) / 86400000);
    return el("p", { class: "center" }, `Cards lock at the end of ${L.lastOpenDay(lock_at)}, New York time. `,
      el("strong", {}, days <= 1 ? "Less than a day left." : `${days} days left.`),
      canShuffle && " Then every card is shuffled once, so nobody can plan a line.");
  }

  function miniCard({ player, stats }, open) {
    const byPosition = new Map(cardOf(player.id).map((p) => [p.position, p]));
    const cells = [];
    for (let i = 0; i < 25; i++) {
      const checked = i === L.CENTER || byPosition.get(i)?.checked_at;
      cells.push(el("span", { class: `dot${checked ? " checked" : byPosition.has(i) ? "" : " empty"}${stats.lineSquares.has(i) ? " line" : ""}` },
        checked ? "✓" : ""));
    }
    const status = open ? `${stats.filled} of 24 filled in` : `${plural(stats.lines.length, "line")}, ${plural(stats.checked, "square")}`;
    return el("a", { class: "mini", href: `#/card/${player.id}`, "data-key": `mini-${player.id}` },
      el("span", { class: "mini-grid", "aria-hidden": "true" }, cells),
      el("span", { class: "mini-name" }, player.name), " ",
      el("span", { class: "quiet" }, status));
  }

  // ---- The 5x5 grid (used by pages 2 and 3) ------------------------------------------

  function bigGrid(player, stats, editing) {
    const byPosition = new Map(cardOf(player.id).map((p) => [p.position, p]));
    const tiles = [];
    for (let i = 0; i < 25; i++) {
      const line = stats.lineSquares.has(i);
      if (i === L.CENTER) {
        tiles.push(el("div", { class: `tile free checked${line ? " line" : ""}` }, el("span", { class: "tile-text" }, "Free")));
        continue;
      }
      const p = byPosition.get(i);
      const key = `tile-${i}`;
      if (!p) {
        tiles.push(editing
          ? button("+", () => editSquare(player, i), { class: "tile empty", "data-key": key, "aria-label": `${squareName(i)}: empty. Add a prediction` })
          : el("div", { class: "tile empty" }, el("span", { class: "hidden" }, `${squareName(i)}: empty`)));
        continue;
      }
      const state = p.checked_at ? (line ? ". Checked off, part of a completed line" : ". Checked off") : "";
      tiles.push(el("button", {
        type: "button", "data-key": key,
        class: `tile${p.checked_at ? " checked" : ""}${line ? " line" : ""}`,
        "aria-label": `${squareName(i)}: ${p.text}. ${p.category}${state}`,
        onclick: () => (editing && !p.checked_at ? editSquare(player, i) : showSquare(p.id)),
      },
      el("span", { class: "tile-top", "aria-hidden": "true" }, el("span", {}, p.category[0]), el("span", { class: "mark" }, p.checked_at ? (line ? "★" : "✓") : "")),
      el("span", { class: "tile-text", "aria-hidden": "true" }, p.text)));
    }
    return el("div", { class: "grid", role: "group", "aria-label": `Bingo card of ${player.name}`, onkeydown: moveWithArrows }, tiles);
  }

  function moveWithArrows(event) {
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -5, ArrowDown: 5 }[event.key];
    if (!step) return;
    const tiles = [...event.currentTarget.children];
    let i = tiles.indexOf(event.target);
    if (i < 0) return;
    event.preventDefault();
    do {
      if (step === -1 && i % 5 === 0) return;
      if (step === 1 && i % 5 === 4) return;
      i += step;
    } while (tiles[i] && tiles[i].tagName !== "BUTTON"); // jump over the free square
    tiles[i]?.focus();
  }

  const legend = () => el("p", { class: "legend quiet" },
    "✓ checked off  ★ checked off, in a completed line", el("br"),
    data.settings.categories.map((c) => `${c[0]} = ${c}`).join("  "));

  // ---- Page 2: one player's card ---------------------------------------------------------

  function cardPage(player) {
    const card = cardOf(player.id);
    const stats = L.cardStats(card);
    const mine = myself()?.id === player.id;
    const unchecked = card.filter((p) => !p.checked_at).length;

    return [
      el("p", { class: "back" }, el("a", { href: "#/" }, "‹ All cards")),
      el("h1", {}, mine ? `${player.name} (you)` : player.name),
      el("p", { class: "center quiet" }, `${plural(stats.lines.length, "line")}, ${stats.checked} of 24 squares checked` +
        (stats.filled < 24 ? `, ${stats.filled} of 24 filled in` : "")),
      bigGrid(player, stats, false),
      stats.lines.length > 0 && el("p", { class: "center" }, `★ Completed: ${stats.lines.map((line) => line.name).join(", ")}`),
      el("div", { class: "actions center" },
        mine && !locked() && button("Edit my card", () => { location.hash = "#/edit"; }, { "data-key": "edit" }),
        unchecked > 0 && button(scan?.running ? "Scanning…" : "Scan news", () => withPlayer(() => startScan(player)),
          { "data-key": "scan", disabled: scan?.running })),
      legend(),
      scanSection(player),
    ];
  }

  function showSquare(id) {
    const p = data.predictions.find((x) => x.id === id);
    if (!p) return;
    const owner = playerById(p.player_id);
    const content = [el("p", { class: "quiet" }, `${owner.name} · ${p.category} · ${squareName(p.position)}`)];

    if (p.checked_at) {
      const who = playerById(p.checked_by)?.name || "a former player";
      content.push(el("p", {}, `✓ Checked off by ${who} on ${L.formatMoment(p.checked_at)}`));
      if (p.event_date) content.push(el("p", {}, `It happened on ${L.formatDay(p.event_date)}`));
      if (p.news_url) content.push(el("p", {}, "News: ", outsideLink(p.news_url, new URL(p.news_url).hostname)));
      content.push(el("div", { class: "actions" }, button("Undo check", () => withPlayer(() => undoCheck(p)))));
    } else {
      content.push(
        el("p", { class: "quiet" }, `News keywords: ${p.keywords || "(none, the text is used)"}`),
        el("div", { class: "actions" },
          button("Check off", () => withPlayer(() => checkOff(p)), { class: "primary" }),
          button("Change keywords", () => withPlayer(() => editKeywords(p)))));
    }
    openDialog(p.text, content);
  }

  // "found" is a headline from the news scan. It fills in the link and the date.
  function checkOff(p, found) {
    const today = L.dayOf(api.now());
    const { news_from, news_until } = data.settings;
    const problem = problemBox();
    const link = el("input", { id: "link", type: "url", inputmode: "url", maxlength: 2000, placeholder: "https://", value: found?.url });
    const date = el("input", { id: "date", type: "date", min: news_from, max: today < news_until ? today : news_until,
      value: found ? L.dayOf(new Date(found.date)) : null });
    openDialog("Check off this square?", [
      form(async () => {
        const url = link.value.trim();
        if (url && !L.safeUrl(url)) return problem.show("bad_link");
        if (date.validity.badInput || (date.value && (date.value < date.min || date.value > date.max))) return problem.show("bad_date");
        const answer = await change("check_square", {
          p_prediction_id: p.id, p_player_id: me.playerId,
          p_news_url: url ? L.safeUrl(url) : null, p_event_date: date.value || null,
        });
        if (!answer.ok) return handleProblem(answer.error, () => withPlayer(() => checkOff(p, found)), problem);
        closeDialog();
        toast("Checked off!");
      },
      el("p", {}, el("strong", {}, p.text)),
      found && el("p", { class: "quiet" }, `Headline: ${found.title} (${found.source})`),
      el("label", { for: "link" }, "News link (optional)"), link,
      el("label", { for: "date" }, "When did it happen? (optional)"), date,
      found && el("p", { class: "hint" }, "Filled in from the headline. Please correct the date if needed."),
      problem,
      el("div", { class: "actions" },
        el("button", { type: "submit", class: "primary" }, "Yes, it happened"),
        button("Cancel", closeDialog))),
    ], { careful: true });
  }

  function undoCheck(p) {
    confirmDialog("Undo this check?", `“${p.text}” will be open again. The saved news link and date are removed.`, "Undo check", async () => {
      const answer = await change("uncheck_square", { p_prediction_id: p.id });
      if (answer.error === "wrong_code") { setTimeout(() => askCode(() => undoCheck(p), "wrong_code")); return null; }
      if (answer.ok) toast("The check was removed.");
      return answer.ok ? null : answer.error;
    });
  }

  function keywordFields(p, getText) {
    const input = el("input", { id: "keywords", type: "text", maxlength: LIMITS.keywords, autocomplete: "off", value: p?.keywords });
    const suggest = button("Suggest from the text", () => { input.value = L.suggestKeywords(getText()); input.focus(); }, { class: "small" });
    return { input, nodes: [
      el("label", { for: "keywords" }, "News search keywords (optional)"), input,
      el("div", { class: "hint" }, "Three or four words work best. Words in \"quotes\" stay together. ", suggest),
    ] };
  }

  function editKeywords(p) {
    const problem = problemBox();
    const { input, nodes } = keywordFields(p, () => p.text);
    openDialog("Change keywords", [
      form(async () => {
        const answer = await change("set_keywords", { p_prediction_id: p.id, p_keywords: input.value });
        if (!answer.ok) return handleProblem(answer.error, () => withPlayer(() => editKeywords(p)), problem);
        closeDialog();
        toast("Keywords saved.");
      },
      el("p", {}, el("strong", {}, p.text)), ...nodes, problem,
      el("div", { class: "actions" }, el("button", { type: "submit", class: "primary" }, "Save"), button("Cancel", closeDialog))),
    ], { careful: true });
  }

  // ---- News scan ----------------------------------------------------------------------------

  // Checks one prediction after the other. Runs only when somebody clicks the button.
  async function startScan(player, onlyIds) {
    if (scan?.running) return;
    if (api.now() < new Date(`${data.settings.news_from}T00:00:00Z`)) return toast(message("too_early"));
    const todo = cardOf(player.id)
      .filter((p) => !p.checked_at && (!onlyIds || onlyIds.includes(p.id)))
      .sort((a, b) => a.position - b.position);
    const mine = { playerId: player.id, running: true, stop: false, total: todo.length, current: 0, results: new Map(), halted: null };
    if (onlyIds && scan?.playerId === player.id) mine.results = new Map([...scan.results].filter(([id]) => !onlyIds.includes(id)));
    scan = mine;

    let failedInARow = 0;
    for (const p of todo) {
      if (mine.stop) { mine.halted = "Stopped."; break; }
      mine.current++;
      render();
      let answer;
      try { answer = await api.scan(me.code, p.id); } catch (error) { answer = { ok: false, error: error.code || "offline" }; }

      if (["wrong_code", "too_many_guesses", "code_not_set", "scan_missing", "scan_refused", "too_early"].includes(answer.error)) {
        mine.halted = message(answer.error);
        if (answer.error === "wrong_code") remember({ code: null });
        mine.current--;
        break;
      }
      if (["already_checked", "no_prediction"].includes(answer.error)) continue; // somebody was faster
      mine.results.set(p.id, answer);

      failedInARow = answer.ok ? 0 : failedInARow + 1;
      if (failedInARow >= 3 && mine.current < mine.total) {
        mine.halted = "Stopped, because three searches in a row failed. The news sources seem to have a problem right now. Please try again later.";
        break;
      }
    }
    mine.running = false;
    await refresh();
  }

  function scanSection(player) {
    if (!scan || scan.playerId !== player.id) return null;
    const entries = [...scan.results].map(([id, answer]) => ({ p: data.predictions.find((x) => x.id === id), answer }))
      .filter(({ p }) => p && !p.checked_at).sort((a, b) => a.p.position - b.p.position);
    const found = entries.filter(({ answer }) => answer.ok && answer.matches.length);
    const nothing = entries.filter(({ answer }) => answer.ok && !answer.matches.length);
    const failed = entries.filter(({ answer }) => !answer.ok);
    const fallback = entries.filter(({ answer }) => answer.ok && answer.failures?.length);
    const notReached = scan.running ? 0 : scan.total - scan.current;

    return el("section", { class: "scan", "aria-labelledby": "scan-title" },
      el("h2", { id: "scan-title" }, "News scan"),
      scan.running && el("div", { class: "center" },
        el("p", { role: "status" }, `Checking ${scan.current} of ${scan.total}`),
        el("progress", { max: scan.total, value: scan.current - 1, "aria-label": "Scan progress" }),
        el("div", { class: "actions center" }, button(scan.stop ? "Stopping…" : "Stop", () => { scan.stop = true; render(); }, { "data-key": "stop", disabled: scan.stop }))),
      !scan.running && el("p", { class: "center", role: "status" }, scan.halted
        ? `⚠ ${scan.halted}${notReached ? ` Not checked: ${plural(notReached, "prediction")}.` : ""}`
        : `Finished: ${plural(scan.total, "prediction")} checked.`),

      failed.length > 0 && el("div", { class: "warning" },
        el("h3", {}, `⚠ The search failed for ${plural(failed.length, "prediction")}`),
        el("p", {}, "This does not mean there is no news. We could not look."),
        el("ul", {}, failed.map(({ p, answer }) => el("li", {}, `${p.text}: `, el("span", { class: "quiet" }, failureText(answer))))),
        !scan.running && button("Try these again", () => startScan(player, failed.map(({ p }) => p.id)), { "data-key": "again" })),

      found.length > 0 && el("h3", {}, "Possible matches"),
      found.length > 0 && el("p", { class: "quiet" }, "Found by comparing words. Please read the article before you check off a square."),
      found.map(({ p, answer }) => el("div", { class: "result" },
        el("h4", {}, p.text),
        el("ul", { class: "matches" }, answer.matches.map((m) => matchItem(p, answer, m))))),

      nothing.length > 0 && el("details", {},
        el("summary", { "data-key": "nothing" }, `No matches found for ${plural(nothing.length, "prediction")}`),
        el("ul", {}, nothing.map(({ p }) => el("li", {}, p.text)))),
      fallback.length > 0 && el("p", { class: "quiet" },
        `Google News did not work for ${plural(fallback.length, "prediction")}, so GDELT was used there instead.`),
      !scan.running && entries.some(({ answer }) => answer.cached) && el("p", { class: "quiet" },
        "Some results are from an earlier scan. Results are kept for 24 hours."));
  }

  const failureText = (answer) => (answer.failures?.length
    ? answer.failures.map((f) => `${f.source} ${f.reason}`).join("; ")
    : message(answer.error));

  function matchItem(p, answer, m) {
    return el("li", {},
      outsideLink(m.url, m.title),
      el("div", { class: "quiet" }, `${m.source}, ${L.formatMoment(m.date)}`),
      el("div", { class: "actions" },
        button("Check off", () => withPlayer(() => checkOff(p, m)), { class: "small", "data-key": `use-${m.url}`, "aria-label": `Check off with this headline: ${m.title}` }),
        button("Dismiss", async (event) => {
          event.target.disabled = true;
          const reply = await change("dismiss_headline", { p_prediction_id: p.id, p_url: m.url, p_title: m.title });
          if (reply.ok) answer.matches = answer.matches.filter((x) => x !== m);
          render();
          if (!reply.ok) handleProblem(reply.error, () => withPlayer(() => {}));
          else toast("Dismissed. This headline will not come back for this prediction.");
        }, { class: "small", "data-key": `no-${m.url}`, "aria-label": `Dismiss this headline: ${m.title}` })));
  }

  // ---- Page 3: editing my own card ------------------------------------------------------------------

  function editPage() {
    const player = myself();
    if (!player) {
      return [el("h1", {}, "Edit my card"),
        el("p", { class: "center" }, "Enter the group code and pick your name first."),
        el("div", { class: "actions center" }, button("Join", () => withPlayer(() => render()), { class: "primary", "data-key": "join" }))];
    }
    if (locked()) {
      return [el("h1", {}, "Edit my card"), lockNotice(),
        el("div", { class: "actions center" }, el("a", { class: "button primary", href: `#/card/${player.id}` }, "See my card"))];
    }
    const card = cardOf(player.id);
    return [
      el("p", { class: "back" }, el("a", { href: `#/card/${player.id}` }, "‹ My card")),
      el("h1", {}, "Edit my card"),
      lockNotice(),
      bigGrid(player, L.cardStats(card), true),
      el("p", { class: "center" }, el("strong", {}, `${card.length} of 24 filled in`),
        card.length < 24 ? ". Tap a + to add a prediction. Everything is saved right away, so you can come back later." : ". Your card is complete!"),
      card.length > 1 && el("div", { class: "actions center" },
        button("Shuffle squares", async (event) => {
          event.target.disabled = true;
          const answer = await change("shuffle_card", { p_player_id: player.id });
          if (answer.ok) toast("Shuffled!"); else { render(); handleProblem(answer.error, () => withPlayer(() => {})); }
        }, { "data-key": "shuffle" })),
      legend(),
    ];
  }

  function editSquare(player, position) {
    const old = cardOf(player.id).find((p) => p.position === position);
    const problem = problemBox();
    const count = el("span", { class: "quiet" });
    const text = el("textarea", { id: "text", rows: 3, maxlength: LIMITS.text, autofocus: true });
    text.value = old?.text || "";
    const { input: keywords, nodes: keywordNodes } = keywordFields(old, () => text.value);
    let ownKeywords = Boolean(old); // stop suggesting once the player typed their own
    keywords.addEventListener("input", () => { ownKeywords = keywords.value !== ""; });
    const update = () => {
      count.textContent = `${text.value.length} / ${LIMITS.text}`;
      if (!ownKeywords) keywords.value = L.suggestKeywords(text.value);
    };
    text.addEventListener("input", update);
    text.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) { event.preventDefault(); text.form.requestSubmit(); }
    });
    update();

    const nextEmpty = () => {
      const used = new Set(cardOf(player.id).map((p) => p.position));
      return Array.from({ length: 24 }, (_, i) => (position + 1 + i) % 25).find((i) => i !== L.CENTER && !used.has(i));
    };

    openDialog(old ? "Edit prediction" : `New prediction (${cardOf(player.id).length + 1} of 24)`, [
      form(async (event) => {
        const category = event.target.querySelector("[name=category]:checked")?.value;
        if (text.value.trim().length < 3) return problem.show("bad_text");
        if (!category) return problem.show("bad_category");
        const answer = await change("save_prediction", {
          p_player_id: player.id, p_position: position, p_text: text.value, p_category: category, p_keywords: keywords.value,
        });
        if (!answer.ok) return handleProblem(answer.error, () => withPlayer(() => editSquare(player, position)), problem);
        const next = event.submitter?.value === "next" ? nextEmpty() : undefined;
        if (next === undefined) { closeDialog(); toast("Saved."); } else { toast("Saved."); returnFocus = `tile-${next}`; editSquare(player, next); }
      },
      el("label", { for: "text" }, "In 2027…"), text,
      el("div", { class: "hint split" }, el("span", {}, HINT), count),
      el("fieldset", {}, el("legend", {}, "Category"),
        data.settings.categories.map((c) => el("label", { class: "choice" },
          el("input", { type: "radio", name: "category", value: c, checked: old?.category === c }), el("span", {}, c)))),
      ...keywordNodes, problem,
      el("div", { class: "actions" },
        el("button", { type: "submit", class: "primary" }, "Save"),
        !old && el("button", { type: "submit", value: "next" }, "Save and add next"),
        old && button("Delete", () => confirmDialog("Delete this prediction?", `“${old.text}”`, "Delete", async () => {
          const answer = await change("delete_prediction", { p_prediction_id: old.id });
          if (answer.ok) toast("Deleted.");
          return answer.ok ? null : answer.error;
        })))),
    ], { careful: true });
  }

  // ---- Drawing the current page ----------------------------------------------------------------------------

  function render() {
    drawDemoBar();
    meButton.textContent = myself()?.name || "Join";
    if (!data) {
      main.replaceChildren(el("div", { class: "center" },
        el("h1", {}, "The cards could not be loaded"),
        el("p", {}, message(loadError)),
        el("p", { class: "quiet" }, "If this keeps happening, the free Supabase project may be paused. The README explains how to wake it up."),
        el("div", { class: "actions center" }, button("Try again", refresh, { class: "primary", "data-key": "retry" }))));
      return;
    }

    const focused = document.activeElement?.dataset?.key;
    const [, page, id] = location.hash.split("/");
    const player = page === "card" ? playerById(decodeURIComponent(id || "")) : null;
    let content, title = "Bingo 2027";
    if (player) { content = cardPage(player); title = `${player.name} – Bingo 2027`; }
    else if (page === "edit") { content = editPage(); title = "Edit my card – Bingo 2027"; }
    else content = homePage();
    document.title = title;

    const openDetails = main.querySelector("details[open]") !== null;
    main.replaceChildren(...content.flat().filter(Boolean));
    if (openDetails) main.querySelector("details")?.setAttribute("open", "");
    if (focused && !dialog.open) document.querySelector(`[data-key="${CSS.escape(focused)}"]`)?.focus({ preventScroll: true });
  }

  function drawDemoBar() {
    const bar = document.getElementById("demo-bar");
    bar.hidden = !api.demo;
    if (!api.demo || bar.childElementCount) return;
    const halfFilled = Boolean(config.SUPABASE_URL) !== Boolean(config.SUPABASE_PUBLISHABLE_KEY);
    bar.append(
      el("strong", {}, halfFilled ? "Demo mode: only one of the two values in config.js is filled in." : "Demo with sample cards."),
      el("span", {}, `Code: ${api.code}`),
      el("label", {}, "Date: ", el("select", { onchange: (event) => { api.preview = event.target.value; scan = null; refresh(); } },
        Object.entries(api.previews).map(([key, p]) => el("option", { value: key, selected: key === api.preview }, p.label)))),
      button("Reset", () => { api.reset(); scan = null; refresh(); toast("The demo was reset."); }, { class: "small" }));
  }

  // ---- Start ---------------------------------------------------------------------------------------------------

  document.getElementById("help-button").addEventListener("click", showHelp);
  meButton.addEventListener("click", showMe);
  window.addEventListener("hashchange", () => {
    closeDialog();
    render();
    window.scrollTo(0, 0);
    main.focus({ preventScroll: true });
  });
  // Show changes made by others when somebody returns to this tab.
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden && data && !dialog.open && !scan?.running) refresh();
  });

  try {
    api = config.SUPABASE_URL && config.SUPABASE_PUBLISHABLE_KEY
      ? window.BingoLive.createLiveApi(config)
      : window.BingoDemo.createDemoApi();
    refresh();
  } catch (error) {
    main.replaceChildren(el("p", { class: "warning" }, `⚠ ${message(error.code)}`));
  }
})();
