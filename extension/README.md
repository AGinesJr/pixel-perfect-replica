# Badgester — Save Jobs to Tracker (browser extension)

Manifest V3, plain HTML/CSS/JS, no build step. Permissions: `activeTab`,
`scripting`, `storage` only — no host permissions, no background script,
no content scripts. The page is read only when the user clicks
"Read this page", fields are reviewed in the popup, and saving POSTs to
the user's own Badgester account (paired with a one-time code from
Account → Browser extension).

- Chrome: load/submit this folder as-is (`manifest.json`).
- Edge: same package, free via Microsoft Partner Center.
- Firefox: swap in `manifest.firefox.json` as `manifest.json` first
  (replace the placeholder gecko ID with an owned-domain ID).

Full setup, privacy policy draft, store listing copy, reviewer
instructions, and the $5 Chrome Web Store wall:
`docs/tier3-extension-setup.md`.
