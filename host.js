/* TV host <-> phones bridge.
   Loaded after the game script, so it can read the game's top-level state
   (scores, match, fmPhase, timerPhase, ...) and call its functions.
   The TV is the single source of truth: it broadcasts a full state
   snapshot whenever anything visible changes, and applies the small
   "action" messages phones send (STOP, BUZZ, Passed it!, typed answers). */
(function () {
  "use strict";
  const LS = "xmaswheel-host-v1";
  const local = PartyNet.local;
  let saved = {};
  try { saved = JSON.parse(localStorage.getItem(LS)) || {}; } catch (e) { saved = {}; }

  const qs = new URLSearchParams(location.search);
  let room = PartyNet.cleanCode(qs.get("room")) || saved.room || "";
  if (room.length !== 4) room = PartyNet.makeCode();
  let pin = saved.pin || String(1000 + Math.floor(Math.random() * 9000));

  // Same room as last time (TV refreshed mid-party): bring the night's score back.
  if (saved.room === room && saved.scores) {
    scores.santa = saved.scores.santa | 0;
    scores.grinch = saved.scores.grinch | 0;
    nightWinner = saved.nightWinner || null;
    renderScores();
  }
  function save() {
    try { localStorage.setItem(LS, JSON.stringify({ room, pin, scores, nightWinner })); } catch (e) {}
  }

  /* ---------------- players ---------------- */
  const players = new Map(); // pid -> { pid, name, team, role, seen }
  const cleanName = (s) => String(s || "").replace(/\s+/g, " ").trim().slice(0, 20) || "Elf";
  const cleanTeam = (t) => (t === "grinch" ? "grinch" : "santa");
  function playerList() {
    return [...players.values()].filter((p) => p.role === "player")
      .map((p) => ({ pid: p.pid, name: p.name, team: p.team }));
  }
  setInterval(() => {
    const now = Date.now();
    let changed = false;
    players.forEach((p, id) => { if (now - p.seen > 40000) { players.delete(id); changed = true; } });
    if (changed) {
      if (revClaim && !players.has(revClaim.pid)) { revClaim = null; revRender(); }
      renderLobby(); schedule();
    }
  }, 5000);

  /* ---------------- lobby UI ---------------- */
  let lobbyOpen = true;
  const lobby = $("#lobby"), badge = $("#joinBadge");
  function joinUrl() {
    const base = location.origin + location.pathname.replace(/tv(\.html)?$/, "");
    return base + "?room=" + room + (local ? "&local=1" : "");
  }
  function qrSvg(text) {
    try {
      const q = qrcode(0, "M");
      q.addData(text); q.make();
      return q.createSvgTag({ cellSize: 4, margin: 0, scalable: true });
    } catch (e) { return ""; }
  }
  function renderJoinInfo() {
    const url = joinUrl();
    $("#lobbyQr").innerHTML = qrSvg(url);
    $("#badgeQr").innerHTML = qrSvg(url);
    $("#lobbyUrl").textContent = location.host + location.pathname.replace(/tv(\.html)?$/, "");
    $("#lobbyCode").textContent = room;
    $("#badgeCode").textContent = room;
    $("#topCode").textContent = room;
    $("#lobbyPin").textContent = "••••";
  }
  let lobbySig = "";
  function renderLobby() {
    const list = playerList();
    const sig = JSON.stringify(list);
    if (sig === lobbySig) return;
    lobbySig = sig;
    ["santa", "grinch"].forEach((t) => {
      const box = $(t === "santa" ? "#lobbySanta" : "#lobbyGrinch");
      box.innerHTML = "";
      const mine = list.filter((p) => p.team === t);
      if (!mine.length) {
        const e = document.createElement("span");
        e.className = "lobby-empty"; e.textContent = "Nobody yet — join on your phone!";
        box.appendChild(e);
      }
      mine.forEach((p) => {
        const s = document.createElement("span");
        s.className = "lobby-name"; s.textContent = p.name;
        box.appendChild(s);
      });
    });
    $("#playersCount").textContent = `· ${list.length} player${list.length === 1 ? "" : "s"}`;
    $("#badgeCount").textContent = `${list.length} player${list.length === 1 ? "" : "s"}`;
  }
  function setLobby(open) {
    lobbyOpen = open;
    lobby.hidden = !open;
    badge.hidden = true; // join info lives in the top bar + this lobby
    if (open) setTimeout(() => $("#lobbyClose").focus(), 30);
    else { const b = $(".screen.active .btn-big, .screen.active button"); if (b) b.focus(); }
    schedule();
  }
  $("#lobbyClose").addEventListener("click", () => setLobby(false));
  let pinTimer = null;
  $("#lobbyShowPin").addEventListener("click", () => {
    $("#lobbyPin").textContent = pin;
    $("#lobbyShowPin").textContent = "PIN showing — hides in 15s";
    clearTimeout(pinTimer);
    pinTimer = setTimeout(() => { $("#lobbyPin").textContent = "••••"; $("#lobbyShowPin").textContent = "Show host PIN"; }, 15000);
  });
  $("#playersBtn").addEventListener("click", () => setLobby(true));
  $("#lobbyNewRoom").addEventListener("click", () => {
    if (!confirm("Start a new room code? Everyone's phone will need to rejoin.")) return;
    room = PartyNet.makeCode();
    pin = String(1000 + Math.floor(Math.random() * 9000));
    players.clear(); lobbySig = "";
    renderJoinInfo(); renderLobby(); save();
    openNet();
  });
  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape" && lobbyOpen) { e.preventDefault(); e.stopImmediatePropagation(); setLobby(false); }
  }, true);

  /* ---------------- state snapshot ---------------- */
  const txt = (sel) => { const el = $(sel); return el ? el.textContent.replace(/\s+/g, " ").trim() : ""; };
  let ridSeq = 0;
  /* The host phone gets every visible TV button, sorted into groups so it
     can lay them out the same way in every game:
       team  — Santa/Grinch pairs (round winners, "starts"), with a side
       score — the wheel screen's −/+ score fixes, with a side
       util  — back, reset, sound
       main  — everything else (the game's own actions) */
  function remoteButtons() {
    const roots = lobbyOpen ? ["#lobby"] : [".screen.active"];
    const out = [];
    roots.forEach((r) => $$(r + " button").forEach((b) => {
      if (b.offsetParent === null || b.hidden) return;
      if (b.id === "lobbyNewRoom" || b.id === "lobbyShowPin" || b.id === "playersBtn" || b.id === "revPeekBtn" || b.hasAttribute("data-undo")) return;
      // Wrong Answers Only has its own Santa/Grinch win buttons (they also deal
      // the next prompt) — skip the duel bar's duplicates there.
      if (currentScreen === "screen-wrong" && b.matches("[data-round-win]")) return;
      if (!b.dataset.rid) b.dataset.rid = "b" + (++ridSeq);
      const cls = b.className;
      let label = (b.getAttribute("aria-label") || b.textContent).replace(/\s+/g, " ").trim().slice(0, 60);
      let group = "main", side = null;
      if (b.matches("[data-round-win], #wrongSantaBtn, #wrongGrinchBtn, #timerStartSanta, #timerStartGrinch, .award-btn")) {
        group = "team";
        side = /santa/i.test((b.dataset.roundWin || "") + " " + b.id + " " + cls) ? "santa" : "grinch";
        if (b.id === "wrongSantaBtn" || b.id === "wrongGrinchBtn") label = `${side === "santa" ? "Santa" : "Grinch"} wins round`;
        if (b.id === "timerStartSanta" || b.id === "timerStartGrinch") label = `${side === "santa" ? "Santa" : "Grinch"} starts`;
      } else if (b.matches("[data-adj]")) {
        group = "score";
        const parts = b.dataset.adj.split(",");
        side = parts[0];
        label = parseInt(parts[1], 10) > 0 ? "+1" : "−1";
      } else if (b.matches(".back-btn, .match-reset-btn, #soundBtn")) {
        group = "util";
      } else if (!b.disabled && b.matches(".hub-btn")) {
        label = "SPIN";
      }
      // Disabled buttons only matter for the team row (keeps it from jumping around).
      if (b.disabled && group !== "team") return;
      out.push({
        id: b.dataset.rid, label, group, side, disabled: !!b.disabled,
        tone: /btn-red|award-btn santa/.test(cls) ? "red" : /btn-green|award-btn grinch/.test(cls) ? "green"
          : /btn-gold|hub-btn/.test(cls) ? "gold" : "plain"
      });
    }));
    return out;
  }

  const hasRemote = () => [...players.values()].some((p) => p.role === "remote");

  function gameState(screen) {
    switch (screen) {
      case "screen-fastmoney": {
        const item = fmDeck[fmIdx];
        const revealed = fmPhase !== "idle" && fmPhase !== "answering";
        return {
          phase: fmPhase, label: txt("#fmPromptLabel"), progress: txt("#fmProgress"),
          // While players answer, the prompt is secret: it never goes in the
          // public state — the host phone gets it over the encrypted link.
          prompt: fmPhase === "answering" || fmPhase === "idle" ? null : (item ? item.q : null),
          totals: { santa: fmTotals.santa, grinch: fmTotals.grinch },
          locks: { santa: !!fmLocks.santa, grinch: !!fmLocks.grinch },
          board: revealed && item ? item.answers.map((a) => ({ t: a.t, pts: a.pts })) : null,
          picks: { santa: fmPicks.santa, grinch: fmPicks.grinch },
          status: txt("#fmStatus")
        };
      }
      case "screen-timer": {
        const att = (a) => a ? { elapsed: Math.round(a.elapsed * 100) / 100, diff: a.diffCs, side: a.side } : null;
        return {
          phase: timerPhase, target: timerTargetVal, turn: timerTurn, running: timerRunning, runId: timerRunId,
          attempts: { santa: att(timerAttempts.santa), grinch: att(timerAttempts.grinch) },
          winner: timerWinner, status: txt("#timerStatus")
        };
      }
      case "screen-bomb": {
        const ball = $("#bombBall");
        return {
          running: bombRunning, blown: ball.classList.contains("blown"), danger: ball.classList.contains("danger"),
          prompt: txt("#bombPrompt"), passes: txt("#bombPasses"), status: txt("#bombStatus")
        };
      }
      case "screen-five":
        return { prompt: txt("#fivePrompt"), running: fiveRunning, runId: fiveRunId, status: txt("#fiveStatus") };
      case "screen-lyric": {
        const item = LYRICS[lyricIdx] || { line: "", answer: "" };
        return { line: item.line, answer: lyricShown ? item.answer : null, buzz: lyricBuzz, status: txt("#lyricStatus") };
      }
      case "screen-wrong":
        return { prompt: txt("#wrongPrompt"), status: txt("#wrongStatus") };
      case "screen-reverse":
        return {
          turn: revTurn, recorder: revClaim ? { pid: revClaim.pid, name: revClaim.name } : null,
          shown: revShown, word: revShown ? revSecret : null,   // secret until the host reveals it
          guessCount: revGuesses.length,
          guesses: revShown ? revGuesses.map((g) => ({ name: g.name, team: g.team, text: g.text, right: revNorm(g.text) === revNorm(revSecret) })) : null,
          has1: !!revBlob1, has2: !!revBlob2, status: txt("#revStatus")
        };
      case "screen-matchup":
        return { summary: txt("#matchSummary") };
      case "screen-winner":
        return { title: txt("#winnerTitle"), detail: txt("#winnerDetail"), note: txt("#winnerPointNote"), team: lastWin ? lastWin.winner : null };
      case "screen-night":
        return { title: txt("#nightTitle"), detail: txt("#nightDetail"), note: txt("#nightPointNote"), team: nightWinner };
      default: {
        const bannerOn = !$("#winBanner").hidden;
        return {
          spinning,
          landed: !spinning && landedGame && !$("#upNext").hidden ? { name: landedGame.name, desc: landedGame.desc } : null,
          result: txt("#resultLine"),
          banner: bannerOn ? { title: txt("#winBannerTitle"), detail: txt("#winBannerDetail"), team: nightWinner || (lastWin && lastWin.winner) } : null
        };
      }
    }
  }
  function buildState() {
    const g = GAMES.find((x) => x.id === match.gameId);
    return {
      room,
      screen: currentScreen.replace("screen-", ""),
      lobby: lobbyOpen,
      scores: { santa: scores.santa, grinch: scores.grinch },
      target: NIGHT_TARGET,
      nightWinner,
      players: playerList(),
      match: {
        gameId: match.gameId, name: g ? g.name : "", spinner: match.spinner, format: match.format,
        target: match.target, wins: { santa: match.wins.santa, grinch: match.wins.grinch },
        over: match.over, winner: match.winner
      },
      game: gameState(currentScreen),
      undo: window.partyUndo ? window.partyUndo.label() : null,
      buttons: hasRemote() ? remoteButtons() : null
    };
  }

  /* ---------------- sending (throttled, deduped) ---------------- */
  let net = null, seq = 0, lastJson = "", pending = false, lastSent = 0;
  function schedule() {
    if (pending) return;
    pending = true;
    setTimeout(flush, Math.max(0, 110 - (Date.now() - lastSent)));
  }
  function flush(force) {
    pending = false;
    if (!net) return;
    sendSecrets(force === true);
    sendPlayerSecrets(force === true);
    const s = buildState();
    const json = JSON.stringify(s);
    if (force !== true && json === lastJson) return;
    lastJson = json; lastSent = Date.now(); save();
    net.send({ t: "state", seq: ++seq, s });
  }
  // Anything visible changing on the TV is a state change worth sending.
  new MutationObserver((muts) => {
    for (const m of muts) {
      const el = m.target.nodeType === 1 ? m.target : m.target.parentElement;
      if (el && (el.closest("#lobby") || el.closest("#joinBadge") || el.closest("#snow"))) continue;
      schedule(); return;
    }
  }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: ["class", "hidden", "disabled"] });
  setInterval(() => flush(true), 4000); // heartbeat for late joiners

  /* ---------------- host phone login (encrypted) ----------------
     1. phone -> hello {role:"remote", pub}      (its ECDH public key)
     2. TV    -> challenge {tvPub}               (both derive one AES key)
     3. phone -> auth {iv, ct}                   (the PIN, encrypted)
     4. TV    -> welcome, then sec {iv, ct}      (secrets, encrypted)
     Host taps come back as encrypted "sact" messages with a counter, so a
     guest can't fake host taps or replay them. */
  // Retries loading the crypto library if it didn't come down with the page.
  const tvKeys = PartyCrypto.ensure().then((ok) => { if (!ok) throw new Error("no crypto"); return PartyCrypto.genKeys(); });
  tvKeys.catch(() => {});
  const pendingAuth = new Map(); // pid -> { key, pubStr, name }
  let pinFails = [];
  function deny(pid, why) { net.send({ t: "denied", pid, why }); }
  async function remoteHello(msg) {
    if (!msg.pub) { deny(msg.pid, "The TV couldn’t start host login — refresh the TV page and try again."); return; }
    const pubStr = JSON.stringify(msg.pub);
    const ex = players.get(msg.pid);
    if (ex && ex.role === "remote" && ex.pubStr === pubStr) {
      ex.seen = Date.now();
      net.send({ t: "welcome", pid: msg.pid, role: "remote" });
      flush(true);
      return;
    }
    try {
      const kp = await tvKeys;
      const key = await PartyCrypto.derive(kp.privateKey, msg.pub);
      pendingAuth.set(msg.pid, { key, pubStr, name: cleanName(msg.name) });
      net.send({ t: "challenge", pid: msg.pid, tvPub: kp.pubJwk });
    } catch (e) {
      deny(msg.pid, "The TV couldn’t start host login — refresh the TV page and try again.");
    }
  }
  async function remoteAuth(msg) {
    const pd = pendingAuth.get(msg.pid);
    if (!pd) return;
    const now = Date.now();
    pinFails = pinFails.filter((t) => now - t < 5 * 60000);
    if (pinFails.length >= 5) { deny(msg.pid, "Too many wrong PINs — wait a few minutes, then try again."); return; }
    let body = null;
    try { body = await PartyCrypto.decrypt(pd.key, msg); } catch (e) { body = null; }
    if (!body || String(body.pin) !== pin) {
      pinFails.push(now);
      deny(msg.pid, "That host PIN doesn't match. Tap “Show host PIN” on the TV's join screen to see it.");
      return;
    }
    pendingAuth.delete(msg.pid);
    players.set(msg.pid, { pid: msg.pid, name: pd.name, team: "santa", role: "remote", seen: now, key: pd.key, pubStr: pd.pubStr, ctr: 0 });
    net.send({ t: "welcome", pid: msg.pid, role: "remote" });
    renderLobby();
    flush(true);
  }
  async function remoteAction(msg) {
    const p = players.get(msg.pid);
    if (!p || p.role !== "remote" || !p.key) { net.send({ t: "who", pid: msg.pid }); return; }
    let body;
    try { body = await PartyCrypto.decrypt(p.key, msg); } catch (e) { return; }
    if (!(body.n > p.ctr)) return; // replayed or stale
    p.ctr = body.n; p.seen = Date.now();
    handleAction(p, body);
  }
  /* What only the host should see. */
  function buildSecrets() {
    const sec = { screen: currentScreen.replace("screen-", "") };
    if (currentScreen === "screen-home" && spinning && landedGame) sec.wheel = landedGame.name;
    const item = fmDeck[fmIdx];
    if (currentScreen === "screen-fastmoney" && fmPhase !== "idle" && item) {
      sec.fm = {
        phase: fmPhase, prompt: item.q, tiebreak: fmIdx >= 5,
        answers: item.answers.map((a) => ({ t: a.t, pts: a.pts })),
        typed: { santa: fmLocks.santa, grinch: fmLocks.grinch }
      };
    }
    if (currentScreen === "screen-lyric" && LYRICS[lyricIdx]) {
      sec.lyric = { line: LYRICS[lyricIdx].line, answer: LYRICS[lyricIdx].answer, shown: lyricShown };
    }
    if (currentScreen === "screen-reverse") {
      sec.rev = { word: revSecret, shown: revShown, turn: revTurn, recorder: revClaim ? revClaim.name : null,
        guesses: revGuesses.map((g) => ({ name: g.name, team: g.team, text: g.text, right: revNorm(g.text) === revNorm(revSecret) })) };
    }
    if (currentScreen === "screen-bomb" && bombRunning) {
      sec.bomb = { fuseLeftMs: Math.max(0, Math.round(bombDur - (performance.now() - bombStartT))) };
    }
    return sec;
  }
  let lastSecSig = "";
  async function sendSecrets(force) {
    const remotes = [...players.values()].filter((p) => p.role === "remote" && p.key);
    if (!remotes.length || !net) return;
    const sec = buildSecrets();
    const sig = JSON.stringify(Object.assign({}, sec, { bomb: !!sec.bomb }));
    if (!force && sig === lastSecSig) return;
    lastSecSig = sig;
    for (const r of remotes) {
      try { const enc = await PartyCrypto.encrypt(r.key, sec); net.send({ t: "sec", pid: r.pid, iv: enc.iv, ct: enc.ct }); } catch (e) {}
    }
  }

  /* ---------------- receiving phone actions ---------------- */
  function b64ToBlob(b64, mime) {
    const bin = atob(b64), arr = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) arr[i] = bin.charCodeAt(i);
    return new Blob([arr], { type: mime || "audio/webm" });
  }
  function revAcceptClip(which, blob) {
    if (which === 1) {
      revBlob1 = blob; revBlob2 = null;
      $("#revPlayRev1").disabled = false; $("#revRec2").disabled = false;
      $("#revPlayOrig").disabled = false; $("#revPlayRev2").disabled = true;
      revSetStatus("📱 The word just came in from the phone! Play it backwards for the room.", "good");
    } else {
      revBlob2 = blob;
      $("#revPlayRev2").disabled = false;
      revSetStatus("📱 The imitation just came in! Play it backwards — does the room hear the word?", "good");
    }
    sfx.pop();
  }
  const clickIf = (sel) => { const b = $(sel); if (b && !b.disabled && !b.hidden) b.click(); };
  let lastBombPass = 0;

  function onMessage(msg) {
    if (!msg || typeof msg !== "object") return;
    if (msg.t === "hello" && msg.role === "remote") { remoteHello(msg); return; }
    if (msg.t === "auth") { remoteAuth(msg); return; }
    if (msg.t === "sact") { remoteAction(msg); return; }
    if (msg.t === "hello") { playerHello(msg); return; }
    if (msg.t === "ping") {
      const p = players.get(msg.pid);
      if (p) p.seen = Date.now(); else net.send({ t: "who", pid: msg.pid });
      return;
    }
    if (msg.t === "bye") { const b = players.get(msg.pid); if (b && b.role !== "remote") { players.delete(msg.pid); renderLobby(); schedule(); } return; }
    if (msg.t !== "act") return;
    const p = players.get(msg.pid);
    if (!p) { net.send({ t: "who", pid: msg.pid }); return; }
    if (p.role === "remote") return; // host taps must arrive encrypted ("sact")
    p.seen = Date.now();
    handleAction(p, msg);
  }

  /* Every player phone also gets a private encrypted link (no PIN), so the
     TV can hand ONE phone a secret — e.g. Reverse Audio's word goes only
     to the recorder. A pid keeps the public key it first joined with, so a
     guest can't re-key someone else's phone and read their secrets. */
  async function playerHello(msg) {
    const was = players.get(msg.pid);
    if (was && was.role === "remote") return; // a host phone can't be hijacked by a plain hello
    const pubStr = msg.pub ? JSON.stringify(msg.pub) : "";
    if (was && was.pubStr && pubStr !== was.pubStr) return; // key mismatch: ignore
    let key = was ? was.key : null;
    let tvPub = null;
    if (pubStr) {
      try {
        const kp = await tvKeys;
        tvPub = kp.pubJwk;
        if (!key) key = await PartyCrypto.derive(kp.privateKey, msg.pub);
      } catch (e) { key = null; }
    }
    const isNew = !players.has(msg.pid);
    players.set(msg.pid, {
      pid: msg.pid, name: cleanName(msg.name), team: cleanTeam(msg.team), role: "player", seen: Date.now(),
      key, pubStr: key ? pubStr : "", lastPsec: ""
    });
    if (isNew) sfx.pop();
    renderLobby();
    net.send({ t: "welcome", pid: msg.pid, role: "player", tvPub });
    flush(true);
  }
  // What ONE player's phone should privately see right now (or null).
  function playerSecret(p) {
    if (currentScreen === "screen-reverse" && revClaim && revClaim.pid === p.pid) {
      return { screen: "reverse", word: revSecret };
    }
    return null;
  }
  async function sendPlayerSecrets(force) {
    for (const p of players.values()) {
      if (p.role !== "player" || !p.key) continue;
      const sec = playerSecret(p);
      const sig = JSON.stringify(sec);
      if (!force && sig === p.lastPsec) continue;
      p.lastPsec = sig;
      try { const enc = await PartyCrypto.encrypt(p.key, sec || { screen: null }); net.send({ t: "psec", pid: p.pid, iv: enc.iv, ct: enc.ct }); } catch (e) {}
    }
  }

  function handleAction(p, m) {
    const scr = currentScreen;
    if (p.role === "remote" && m.a === "click") {
      if (m.id === "__lobby") { setLobby(!lobbyOpen); return; }
      if (m.id === "__undo") { if (window.partyUndo) window.partyUndo.run(); return; }
      const b = document.querySelector(`[data-rid="${String(m.id).replace(/[^a-z0-9]/gi, "")}"]`);
      if (b && !b.disabled && b.offsetParent !== null && b.id !== "lobbyNewRoom") { b.click(); }
      return;
    }
    switch (m.a) {
      case "spin":
        if (scr === "screen-home" && !spinning) { if (lobbyOpen) setLobby(false); spinWheel(); }
        break;
      case "timerStart": // "our team starts" — only while choosing who goes first
        if (scr === "screen-timer" && timerPhase === "choose" && !match.over) startTimerFor(p.team);
        break;
      case "timerNext":
        if (scr !== "screen-timer") break;
        if (timerPhase === "between" && otherTeam(timerTurn) === p.team) startTimerFor(p.team);
        else if (timerPhase === "judged") clickIf("#timerNextBtn");
        break;
      case "timerStop": {
        const el = Number(m.elapsed);
        if (scr === "screen-timer" && timerRunning && timerTurn === p.team && m.runId === timerRunId && el > 0 && el < 120) stopTimer(el);
        break;
      }
      case "fmAnswer":
        if (scr === "screen-fastmoney" && fmPhase === "answering") {
          const text = String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 60);
          if (!text) break;
          fmLocks[p.team] = { text, name: p.name };
          renderFmLocks(); sfx.tick();
        }
        break;
      case "bombPass":
        if (scr === "screen-bomb" && bombRunning && Date.now() - lastBombPass > 700) {
          lastBombPass = Date.now();
          clickIf("#bombPass");
        }
        break;
      case "lyricBuzz":
        if (scr === "screen-lyric" && !lyricBuzz && !lyricShown && lyricIdx >= 0) {
          lyricBuzz = { team: p.team, name: p.name };
          renderLyricBuzz();
          tone(988, 0.25, "square", 0.12); tone(1319, 0.3, "square", 0.1, 0.12);
        }
        break;
      case "revClaim": // "I'm recording this round"
        if (scr === "screen-reverse" && p.team === revTurn && !revShown) {
          const stale = revClaim && !players.has(revClaim.pid);
          if (!revClaim || stale) { revClaim = { pid: p.pid, name: p.name }; revGuesses = revGuesses.filter((g) => g.pid !== p.pid); sfx.pop(); revRender(); }
        }
        break;
      case "revRelease":
        if (scr === "screen-reverse" && revClaim && revClaim.pid === p.pid) { revClaim = null; revRender(); }
        break;
      case "revGuess":
        if (scr === "screen-reverse" && !revShown && !(revClaim && revClaim.pid === p.pid)) {
          const text = String(m.text || "").replace(/\s+/g, " ").trim().slice(0, 40);
          if (!text) break;
          revGuesses = revGuesses.filter((g) => g.pid !== p.pid);
          revGuesses.push({ pid: p.pid, name: p.name, team: p.team, text });
          sfx.tick(); revRender();
        }
        break;
      case "revClip":
        if (revClaim && revClaim.pid !== p.pid) break; // only the recorder's phone
        if (scr === "screen-reverse" && (m.which === 1 || m.which === 2) && typeof m.b64 === "string") {
          try { revAcceptClip(m.which, b64ToBlob(m.b64, m.mime)); } catch (e) {}
        }
        break;
      case "revPlay":
        if (scr !== "screen-reverse" || (revClaim && revClaim.pid !== p.pid)) break;
        if (m.which === "rev1") playBlob(revBlob1, true);
        else if (m.which === "rev2") playBlob(revBlob2, true);
        else if (m.which === "orig") playBlob(revBlob1, false);
        break;
      case "revNewWord":
        if (scr === "screen-reverse" && revClaim && revClaim.pid === p.pid) clickIf("#revNewWord");
        break;
    }
  }

  /* ---------------- connection ---------------- */
  function setNetStatus(s) {
    const dot = $("#netDot"), t = $("#netText");
    dot.className = "net-dot" + (s === "live" ? " live" : s === "offline" ? " offline" : "");
    t.textContent = s === "live" ? (local ? "Live (local test mode)" : "Live — phones can join")
      : s === "offline" ? "Connection lost — retrying…" : "Connecting…";
    if (s === "live") flush(true);
  }
  function openNet() {
    if (net) { try { net.send({ t: "closed" }); net.close(); } catch (e) {} }
    net = PartyNet.connect(room, onMessage, setNetStatus);
    lastJson = "";
    if (history.replaceState) {
      const u = new URL(location.href); u.searchParams.set("room", room);
      history.replaceState(null, "", u);
    }
  }

  /* Keep the TV/laptop screen from dimming or screensaving mid-party.
     (net.js already rebuilds the link when the page wakes or Wi-Fi returns.) */
  let tvLock = null;
  async function tvKeepAwake() {
    if (!("wakeLock" in navigator) || document.visibilityState !== "visible" || (tvLock && !tvLock.released)) return;
    try {
      tvLock = await navigator.wakeLock.request("screen");
      tvLock.addEventListener("release", () => { tvLock = null; setTimeout(tvKeepAwake, 1000); });
    } catch (e) {}
  }
  tvKeepAwake();
  document.addEventListener("visibilitychange", tvKeepAwake);
  document.addEventListener("pointerdown", tvKeepAwake, { passive: true });
  document.addEventListener("keydown", tvKeepAwake);

  renderJoinInfo();
  renderLobby();
  setLobby(true);
  window.addEventListener("load", () => setTimeout(() => { if (lobbyOpen) $("#lobbyClose").focus(); }, 60));
  save();
  openNet();
  window.PartyHost = { get room() { return room; }, get pin() { return pin; }, players, buildState };
})();
