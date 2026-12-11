/* Shared realtime transport for the TV host and the phones.
   One broadcast channel per room. The TV is the source of truth: it
   broadcasts full state snapshots, phones send small "action" messages.
   No database tables are used — Supabase Realtime broadcast only.
   Add ?local=1 to both pages to use a same-browser BroadcastChannel
   instead (handy for testing with two tabs, no network needed). */
(function () {
  "use strict";
  const SUPABASE_URL = "https://cnchsowyukaioujfrups.supabase.co";
  const SUPABASE_KEY = "eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImNuY2hzb3d5dWthaW91amZydXBzIiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODQ1NzY1MzMsImV4cCI6MjEwMDE1MjUzM30.wXV6AEElXg-3AJCOHwcCzJSc9KZkdGAHH5qKhacpjIk";
  const CODE_CHARS = "ABCDEFGHJKLMNPQRSTUVWXYZ"; // no I / O

  const local = new URLSearchParams(location.search).get("local") === "1";

  function makeCode() {
    let s = "";
    for (let i = 0; i < 4; i++) s += CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)];
    return s;
  }
  function cleanCode(s) {
    return String(s || "").toUpperCase().replace(/[^A-Z]/g, "").slice(0, 4);
  }

  /* connect(room, onMessage, onStatus, opts) -> { send(msg), wake(), close() }
     onStatus receives "connecting" | "live" | "offline".
     opts.expectEveryMs: if set and nothing arrives for that long while the
     page is visible, the link is assumed dead and rebuilt (phones use this:
     the TV heartbeats every 4s).
     Phones sleep, lock and change Wi-Fi all night, so every reconnect builds
     a brand-new client + socket instead of reusing a half-dead one: the
     Supabase client hands back the old channel object for the same topic
     until it has finished tearing down, which made quick rejoins fail. */
  function connect(room, onMessage, onStatus, opts) {
    opts = opts || {};
    const name = "xmaswheel-" + room;
    const status = (s) => { try { onStatus && onStatus(s); } catch (e) {} };
    status("connecting");

    if (local || typeof window.supabase === "undefined") {
      const bc = new BroadcastChannel(name);
      bc.onmessage = (e) => onMessage(e.data);
      setTimeout(() => status("live"), 0);
      return {
        send: (msg) => bc.postMessage(msg),
        wake: () => {},
        close: () => bc.close(),
        local: true
      };
    }

    let client = null, ch = null, gen = 0, closed = false, retryTimer = null, isLive = false;
    let lastRx = Date.now(), hiddenAt = 0, quietReconnects = 0;
    const queue = [];
    function open() {
      if (closed) return;
      const my = ++gen;
      client = window.supabase.createClient(SUPABASE_URL, SUPABASE_KEY, {
        auth: { persistSession: false, autoRefreshToken: false, storageKey: "xmaswheel-" + my + "-" + Math.random() },
        realtime: { params: { eventsPerSecond: 40 } }
      });
      ch = client.channel(name, { config: { broadcast: { self: false, ack: false } } });
      ch.on("broadcast", { event: "m" }, ({ payload }) => {
        if (my !== gen) return;
        lastRx = Date.now(); quietReconnects = 0;
        onMessage(payload);
      });
      ch.subscribe((s) => {
        if (my !== gen || closed) return;
        if (s === "SUBSCRIBED") {
          isLive = true; lastRx = Date.now(); status("live");
          while (queue.length) ch.send({ type: "broadcast", event: "m", payload: queue.shift() });
        } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
          isLive = false; status("offline");
          if (!retryTimer) retryTimer = setTimeout(reconnect, 2000);
        }
      });
    }
    function teardown() {
      const c = client;
      gen++; client = null; ch = null; isLive = false;
      if (c) {
        try {
          Promise.resolve(c.removeAllChannels()).catch(() => {})
            .then(() => { try { c.realtime.disconnect(); } catch (e) {} });
        } catch (e) {}
      }
    }
    function reconnect() {
      clearTimeout(retryTimer); retryTimer = null;
      if (closed) return;
      teardown();
      status("connecting");
      open();
    }
    // Called when the page comes back to the foreground / network returns.
    function wake(force) {
      if (closed) return;
      if (force || !isLive) reconnect();
    }
    const onVis = () => {
      if (document.visibilityState === "hidden") { hiddenAt = Date.now(); return; }
      // Asleep for more than a few seconds: the socket is very likely dead
      // even if it still claims to be open, so rebuild it right away.
      wake(hiddenAt && Date.now() - hiddenAt > 5000);
      hiddenAt = 0;
    };
    const onOnline = () => wake(true);
    const onShow = (e) => { if (e.persisted) wake(true); };
    document.addEventListener("visibilitychange", onVis);
    window.addEventListener("online", onOnline);
    window.addEventListener("pageshow", onShow);
    let watchdog = null;
    if (opts.expectEveryMs) {
      watchdog = setInterval(() => {
        if (closed || document.visibilityState !== "visible" || !isLive) return;
        // Back off when the other side is simply not there (TV closed).
        const limit = opts.expectEveryMs * Math.min(8, 1 + quietReconnects);
        if (Date.now() - lastRx > limit) { quietReconnects++; reconnect(); }
      }, 2000);
    }
    open();
    return {
      send(msg) {
        if (isLive && ch) ch.send({ type: "broadcast", event: "m", payload: msg });
        else { queue.push(msg); if (queue.length > 20) queue.shift(); }
      },
      wake,
      close() {
        closed = true; clearTimeout(retryTimer); clearInterval(watchdog);
        document.removeEventListener("visibilitychange", onVis);
        window.removeEventListener("online", onOnline);
        window.removeEventListener("pageshow", onShow);
        teardown();
      },
      local: false
    };
  }

  window.PartyNet = { connect, makeCode, cleanCode, local };

  /* Private TV <-> host-phone link. Everything on the room channel is
     readable by every guest's browser, so host secrets travel encrypted:
     each side makes an X25519 key pair (TweetNaCl, bundled in vendor/ so
     it works on TV browsers without WebCrypto), they swap public keys and
     both derive the same key; messages are sealed with XSalsa20-Poly1305.
     Guests only ever see ciphertext. */
  // nacl is looked up lazily: if vendor/nacl.min.js failed to load (flaky
  // party Wi-Fi), ensure() fetches it again instead of giving up.
  let nacl = null;
  function prep() {
    if (nacl || !window.nacl) return !!nacl;
    nacl = window.nacl;
    try { nacl.randomBytes(1); } catch (e) {
      // Very old browser without crypto.getRandomValues: weak fallback.
      nacl.setPRNG((x, n) => { for (let i = 0; i < n; i++) x[i] = Math.floor(Math.random() * 256); });
    }
    return true;
  }
  prep();
  let loading = null;
  function ensure() {
    if (prep()) return Promise.resolve(true);
    if (!loading) {
      loading = new Promise((resolve) => {
        const sc = document.createElement("script");
        sc.src = "vendor/nacl.min.js?retry=" + Date.now();
        sc.onload = () => resolve(prep());
        sc.onerror = () => { loading = null; resolve(false); };
        document.head.appendChild(sc);
      });
    }
    return loading;
  }
  const toB64 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return btoa(s); };
  const fromB64 = (s) => { const b = atob(String(s)), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  const utf8 = (str) => { const b = unescape(encodeURIComponent(str)), u = new Uint8Array(b.length); for (let i = 0; i < b.length; i++) u[i] = b.charCodeAt(i); return u; };
  const unutf8 = (u8) => { let s = ""; for (let i = 0; i < u8.length; i++) s += String.fromCharCode(u8[i]); return decodeURIComponent(escape(s)); };
  window.PartyCrypto = {
    get available() { return prep(); },
    ensure,
    // savedSecret (base64) re-creates a phone's key pair after a reload, so
    // the TV keeps trusting the same public key for that player.
    async genKeys(savedSecret) {
      let kp = null;
      if (savedSecret) { try { const sk = fromB64(savedSecret); if (sk.length === 32) kp = nacl.box.keyPair.fromSecretKey(sk); } catch (e) {} }
      if (!kp) kp = nacl.box.keyPair();
      return { privateKey: kp.secretKey, secret: toB64(kp.secretKey), pubJwk: { k: toB64(kp.publicKey) } };
    },
    async derive(privateKey, otherPub) {
      const pk = fromB64(otherPub && otherPub.k);
      if (pk.length !== nacl.box.publicKeyLength) throw new Error("bad key");
      return nacl.box.before(pk, privateKey);
    },
    async encrypt(key, obj) {
      const nonce = nacl.randomBytes(nacl.box.nonceLength);
      return { iv: toB64(nonce), ct: toB64(nacl.box.after(utf8(JSON.stringify(obj)), nonce, key)) };
    },
    async decrypt(key, msg) {
      const pt = nacl.box.open.after(fromB64(msg.ct), fromB64(msg.iv), key);
      if (!pt) throw new Error("bad message");
      return JSON.parse(unutf8(pt));
    }
  };
})();
