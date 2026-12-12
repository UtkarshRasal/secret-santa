# Secret Santa Lite

A static, mobile-friendly Secret Santa website built with plain HTML, CSS and JavaScript. It can be hosted on GitHub Pages; no backend, database, build step or API is required.

## Features

- Organizer enters participant names and generates a random one-to-one draw.
- Cryptographically secure shuffle and rejection-sampled derangement (no self-assignments).
- One encrypted invitation link and a separate private PIN per participant.
- Invitation payloads are encrypted in the browser using AES-256-GCM, with a key derived from the PIN using PBKDF2/SHA-256.
- Participants reveal only their own recipient; the same invitation and PIN always reveal the same result.
- Organizer assignment data is saved in the organizer's browser `localStorage`.
- WhatsApp-ready private invitation message, plus copy-link and copy-PIN actions.
- Responsive festive interface and gift reveal animation.

## Run locally

Use a local static server (the Web Crypto API requires a secure context; `localhost` is considered secure):

```bash
python -m http.server 8000
```

Open <http://localhost:8000>.

## Publish with GitHub Pages

1. Create a GitHub repository, for example `secret-santa`.
2. Upload `index.html`, `style.css`, `script.js`, and this README to the repository root.
3. In GitHub, open **Settings → Pages**.
4. Under **Build and deployment**, choose **Deploy from a branch**.
5. Select `master` and `/ (root)`, then save.
6. Wait for GitHub Pages to publish the site. Use the HTTPS URL it provides.

## How to run an event

1. Open the published site on the organizer's own device/browser.
2. Enter the event name and one participant name per line.
3. Click **Shuffle the magic**. The complete assignment mapping and invitation PINs are saved in that browser's local storage.
4. For each person, use **WhatsApp** to send their unique invitation link. The message explicitly says the PIN will be sent separately.
5. Use **Copy PIN** and send that PIN in a separate private message or another channel. Do not post links or PINs in a group chat.
6. Keep the organizer's device/browser private. The organizer's local data is not synced to participants' devices.

## Privacy and limitations — read before using

This is a static site, so there is no server-side identity verification, central reveal tracking, or central recovery. The invitation link contains an encrypted payload, not a plaintext recipient name. The PIN is separate and is used as the encryption password. Anyone who obtains both the link and its PIN can reveal that participant's assignment. Send them separately and only to the intended participant.

The organizer can see all assignments in the organizer's browser by design. Anyone with access to that browser profile or its local storage may also be able to inspect the organizer's data. Do not use a shared/public computer for the draw.

The organizer's assignments and PINs are stored in `localStorage`. Clearing browser data, changing browser/device, or losing that device can permanently lose the organizer's copy. Keep the browser profile and device safe. This version intentionally does not create a backup file because the selected design is local-only.

Participants' revealed names are cached in `sessionStorage` for the current browser session. If that cache is cleared, entering the same PIN again decrypts the same assignment.

A static GitHub Pages site cannot guarantee strong identity, stop people forwarding their credentials, or prevent a determined participant from sharing their own assignment. It is designed for a trusted friends-and-family game, not high-security use.

## Technical notes

- Web Crypto requires HTTPS or localhost. GitHub Pages serves HTTPS.
- The invitation is stored in the URL fragment (`#invite=...`), which browsers do not send as part of the HTTP request to GitHub Pages.
- AES-GCM provides authenticated encryption. Each invitation uses a fresh random salt and IV.
- PBKDF2 uses 250,000 SHA-256 iterations. Each participant has a separately generated 16-character PIN.
- Assignments are generated once when the organizer clicks the button. Repeated participant reveals decrypt the same saved encrypted payload; they do not run the draw again.