# Christmas Eve Party Wheel (multiplayer)

The TV opens `/tv` and runs the game. Guests scan the QR code or type the room code on their phones to join.

- `tv.html`: the game screen the TV shows (wheel, the 7 games, scores)
- `host.js`: makes the TV the host. It sends game state to phones and handles phone taps and the encrypted host-phone login
- `index.html`: the phone page (player and host-phone views)
- `net.js`: realtime link (Supabase Realtime broadcast, no database tables) and encryption helpers (TweetNaCl)
- `vendor/`: bundled libraries (supabase-js, qrcode-generator, tweetnacl) and `awake.mp4`, which keeps older phones' screens on

Deployed on Netlify (static site, settings in `netlify.toml`).

## Testing

Serve the folder: `python3 -m http.server 8765`. Then run a test with `node tests/<name>.js`. The tests need Playwright and Chromium.
Most tests add `?local=1`, which sends messages between browser tabs instead of over the network. `undo_reconnect.js` uses the real Supabase link, and `live*.js` run against the deployed site.
