(() => {
  'use strict';
  const STORAGE_KEY = 'secret-santa-lite-v1';
  const ORGANIZER_NAME = 'Utkarsh';
  const PBKDF2_ITERATIONS = 250000;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const $ = (id) => document.getElementById(id);
  let toastTimer;

  const organizerView = $('organizerView');
  const participantView = $('participantView');
  const invalidView = $('invalidView');

  function showToast(message) {
    const toast = $('toast');
    toast.textContent = message;
    toast.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toast.classList.remove('show'), 2600);
  }
  function showView(view) {
    [organizerView, participantView, invalidView].forEach(v => v.classList.add('hidden'));
    view.classList.remove('hidden');
  }
  function bytesToBase64Url(bytes) {
    let binary = '';
    bytes.forEach(b => binary += String.fromCharCode(b));
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }
  function base64UrlToBytes(value) {
    const base64 = value.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - value.length % 4) % 4);
    const binary = atob(base64);
    return Uint8Array.from(binary, c => c.charCodeAt(0));
  }
  function randomBytes(length) {
    const bytes = new Uint8Array(length);
    crypto.getRandomValues(bytes);
    return bytes;
  }
  function randomInt(max) {
    const limit = Math.floor(0x100000000 / max) * max;
    const array = new Uint32Array(1);
    let value;
    do { crypto.getRandomValues(array); value = array[0]; } while (value >= limit);
    return value % max;
  }
  function secureShuffle(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) {
      const j = randomInt(i + 1);
      [result[i], result[j]] = [result[j], result[i]];
    }
    return result;
  }
  function createDerangement(participants) {
    // Uniformly sample shuffled permutations until no participant is matched to themselves.
    // This is practical for the small groups typical of a friends-and-family draw.
    for (let attempt = 0; attempt < 100000; attempt++) {
      const recipients = secureShuffle(participants);
      if (recipients.every((person, index) => person.id !== participants[index].id)) {
        return participants.map((giver, index) => ({ giver, recipient: recipients[index] }));
      }
    }
    throw new Error('Could not create a valid draw. Please try again.');
  }
  function makePin() {
    // 16 characters from an ambiguity-reduced alphabet: approximately 80 bits of entropy.
    const alphabet = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789';
    return Array.from(randomBytes(16), b => alphabet[b % alphabet.length]).join('');
  }
  async function deriveKey(pin, salt) {
    const material = await crypto.subtle.importKey('raw', encoder.encode(pin), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey(
      { name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' },
      material,
      { name: 'AES-GCM', length: 256 },
      false,
      ['encrypt', 'decrypt']
    );
  }
  async function encryptInvitation(payload, pin) {
    const salt = randomBytes(16);
    const iv = randomBytes(12);
    const key = await deriveKey(pin, salt);
    const ciphertext = await crypto.subtle.encrypt({ name: 'AES-GCM', iv }, key, encoder.encode(JSON.stringify(payload)));
    return { v: 1, s: bytesToBase64Url(salt), i: bytesToBase64Url(iv), c: bytesToBase64Url(new Uint8Array(ciphertext)) };
  }
  async function decryptInvitation(envelope, pin) {
    if (!envelope || envelope.v !== 1 || !envelope.s || !envelope.i || !envelope.c) throw new Error('This invitation is incomplete.');
    const salt = base64UrlToBytes(envelope.s);
    const iv = base64UrlToBytes(envelope.i);
    const ciphertext = base64UrlToBytes(envelope.c);
    if (salt.length !== 16 || iv.length !== 12 || ciphertext.length < 17 || ciphertext.length > 4096) throw new Error('This invitation is invalid.');
    const key = await deriveKey(pin, salt);
    const plaintext = await crypto.subtle.decrypt({ name: 'AES-GCM', iv }, key, ciphertext);
    const payload = JSON.parse(decoder.decode(plaintext));
    if (!payload || typeof payload.recipient !== 'string' || typeof payload.participant !== 'string' || typeof payload.event !== 'string') throw new Error('This invitation could not be verified.');
    return payload;
  }
  function invitationUrl(envelope) {
    const encoded = bytesToBase64Url(encoder.encode(JSON.stringify(envelope)));
    return `${location.origin}${location.pathname}#invite=${encoded}`;
  }
  function parseInvitation() {
    const match = location.hash.match(/^#invite=([A-Za-z0-9_-]+)$/);
    if (!match) return null;
    try {
      const json = decoder.decode(base64UrlToBytes(match[1]));
      const envelope = JSON.parse(json);
      if (!envelope || envelope.v !== 1) return null;
      return envelope;
    } catch { return null; }
  }
  function loadOrganizerData() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); }
    catch { return null; }
  }
  function saveOrganizerData(data) {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(data));
  }
  function organizerInviteError(participantName) {
    const data = loadOrganizerData();
    const isOrganizerBrowser = data && Array.isArray(data.invitations) && data.invitations.length > 0;
    if (!isOrganizerBrowser) return null;

    const normalize = value => String(value || '').trim().normalize('NFKC').toLocaleLowerCase();
    if (normalize(participantName) === normalize(ORGANIZER_NAME)) return null;

    return `This invitation belongs to ${participantName}, not ${ORGANIZER_NAME}. Please open your own invitation.`;
  }
  function normalizeNames(raw) {
    const names = raw.split(/\r?\n/).map(n => n.trim()).filter(Boolean);
    const seen = new Set();
    for (const name of names) {
      const normalized = name.normalize('NFKC').toLocaleLowerCase();
      if (seen.has(normalized)) throw new Error(`Duplicate name: “${name}”. Each participant needs a unique name.`);
      seen.add(normalized);
    }
    if (names.length < 2) throw new Error('Add at least two participants to create a Secret Santa draw.');
    if (names.length > 100) throw new Error('For this lightweight version, please keep the guest list to 100 people or fewer.');
    return names;
  }
  function newId() { return bytesToBase64Url(randomBytes(12)); }

  function renderOrganizer() {
    showView(organizerView);
    const data = loadOrganizerData();
    if (data && Array.isArray(data.invitations) && data.invitations.length) {
      $('eventName').value = data.eventName || 'Secret Santa';
      $('names').value = data.participants.map(p => p.name).join('\n');
      $('setupPanel').classList.add('hidden');
      $('resultsPanel').classList.remove('hidden');
      renderInvitations(data);
    } else {
      $('setupPanel').classList.remove('hidden');
      $('resultsPanel').classList.add('hidden');
    }
    updateNameCount();
  }
  function updateNameCount() {
    const count = $('names').value.split(/\r?\n/).map(n => n.trim()).filter(Boolean).length;
    $('nameCount').textContent = `${count} ${count === 1 ? 'person' : 'people'}`;
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
  function renderInvitations(data) {
    const list = $('inviteList');
    list.innerHTML = '';
    data.invitations.forEach((invite, index) => {
      const card = document.createElement('article');
      card.className = 'invite-card';
      card.innerHTML = `
        <div><div class="invite-person">${escapeHtml(invite.participant)}</div>
        <div class="invite-meta">Assigned recipient: <strong>${escapeHtml(invite.recipient)}</strong></div><div class="invite-meta">Private PIN: <span class="pin-chip">${escapeHtml(invite.pin)}</span></div></div>
        <div class="invite-actions">
          <button class="mini-button" data-action="link" data-index="${index}">Copy link</button>
          <button class="mini-button" data-action="pin" data-index="${index}">Copy PIN</button>
          <button class="mini-button whatsapp" data-action="whatsapp" data-index="${index}">WhatsApp ↗</button>
        </div>`;
      list.appendChild(card);
    });
  }
  async function generateDraw() {
    const error = $('setupError');
    error.textContent = '';
    const button = $('generateBtn');
    button.disabled = true;
    button.innerHTML = '<span>Preparing the magic…</span>';
    try {
      if (!window.isSecureContext || !crypto.subtle) throw new Error('Secure browser encryption is unavailable. Open this site over HTTPS (GitHub Pages provides HTTPS).');
      const names = normalizeNames($('names').value);
      const participants = names.map(name => ({ id: newId(), name }));
      const draw = createDerangement(participants);
      const eventName = $('eventName').value.trim() || 'Secret Santa';
      const invitations = [];
      for (const pair of draw) {
        const pin = makePin();
        const envelope = await encryptInvitation({
          event: eventName,
          participant: pair.giver.name,
          recipient: pair.recipient.name,
          nonce: bytesToBase64Url(randomBytes(16))
        }, pin);
        invitations.push({ participant: pair.giver.name, recipient: pair.recipient.name, pin, envelope, url: invitationUrl(envelope) });
      }
      const data = { version: 1, eventName, createdAt: new Date().toISOString(), participants, invitations };
      saveOrganizerData(data);
      $('setupPanel').classList.add('hidden');
      $('resultsPanel').classList.remove('hidden');
      renderInvitations(data);
      window.scrollTo({ top: $('resultsPanel').offsetTop - 20, behavior: 'smooth' });
    } catch (err) {
      error.textContent = err.message || 'Something went wrong. Please try again.';
    } finally {
      button.disabled = false;
      button.innerHTML = '<span>Shuffle the magic</span><span class="button-sparkle">✧</span>';
    }
  }
  function currentInvite(index) {
    const data = loadOrganizerData();
    return data && data.invitations && data.invitations[index];
  }
  async function copyText(text, message) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(message);
    } catch {
      const input = document.createElement('textarea');
      input.value = text; document.body.appendChild(input); input.select();
      const ok = document.execCommand('copy'); input.remove();
      showToast(ok ? message : 'Copy failed. Please select and copy manually.');
    }
  }
  function invitationMessage(invite) {
    return `🎅 You're invited to ${loadOrganizerData()?.eventName || 'Secret Santa'}!\n\nOpen your private invitation: ${invite.url}\n\nI'll send your PIN separately. Keep both private and don't forward them! 🎁`;
  }
  async function handleInviteAction(event) {
    const button = event.target.closest('button[data-action]');
    if (!button) return;
    const invite = currentInvite(Number(button.dataset.index));
    if (!invite) return;
    const action = button.dataset.action;
    if (action === 'link') await copyText(invite.url, `Private link copied for ${invite.participant}`);
    if (action === 'pin') await copyText(invite.pin, `PIN copied for ${invite.participant}. Send it separately.`);
    if (action === 'whatsapp') window.open(`https://wa.me/?text=${encodeURIComponent(invitationMessage(invite))}`, '_blank', 'noopener,noreferrer');
  }
  async function copyAll() {
    const data = loadOrganizerData();
    if (!data) return;
    const text = data.invitations.map(i => `${i.participant}\nLink: ${i.url}\nPIN (send separately): ${i.pin}`).join('\n\n');
    await copyText(text, 'All invitations copied. Send each link and PIN privately.');
  }
  function resetDraw() {
    const confirmed = window.confirm('Start a new draw? This deletes the current assignments and invitations from this browser. Any links already shared will stop being listed here, but their encrypted contents will still work.');
    if (!confirmed) return;
    localStorage.removeItem(STORAGE_KEY);
    $('resultsPanel').classList.add('hidden');
    $('setupPanel').classList.remove('hidden');
    $('setupError').textContent = '';
    showToast('Ready for a fresh Secret Santa draw.');
  }

  function renderParticipant(envelope) {
    showView(participantView);
    $('pinInput').value = '';
    $('pinError').textContent = '';
    $('pinStep').classList.remove('hidden');
    $('revealResult').classList.add('hidden');
    $('revealBtn').disabled = false;
    $('revealBtn').innerHTML = 'Unwrap my surprise <span>→</span>';
    const reveal = async () => {
      const pin = $('pinInput').value.trim();
      $('pinError').textContent = '';
      if (!pin) { $('pinError').textContent = 'Enter the private PIN from your organizer.'; return; }
      const btn = $('revealBtn'); btn.disabled = true; btn.textContent = 'Unwrapping…';
      try {
        const payload = await decryptInvitation(envelope, pin);
        const accessError = organizerInviteError(payload.participant);
        if (accessError) {
          $('pinError').textContent = accessError;
          $('pinInput').disabled = true;
          btn.disabled = true;
          btn.textContent = 'Not your invitation';
          return;
        }
        $('participantTitle').innerHTML = `A little gift.<br><em>A lovely secret.</em>`;
        $('recipientName').textContent = payload.recipient;
        $('pinStep').classList.add('hidden');
        $('giftClosed').classList.add('hidden');
        $('revealResult').classList.remove('hidden');
        // Remember the revealed result locally for a smooth repeat visit on this browser.
        const cacheKey = `ss-reveal-${envelope.c.slice(0, 24)}`;
        try { sessionStorage.setItem(cacheKey, JSON.stringify({ recipient: payload.recipient, participant: payload.participant })); } catch { /* Storage is optional; PIN can always unlock again. */ }
      } catch {
        $('pinError').textContent = 'That PIN didn’t unlock this invitation. Check it and try again.';
        btn.disabled = false; btn.innerHTML = 'Unwrap my surprise <span>→</span>';
      }
    };
    $('revealBtn').onclick = reveal;
    $('pinInput').onkeydown = event => { if (event.key === 'Enter') reveal(); };
    const cacheKey = `ss-reveal-${envelope.c.slice(0, 24)}`;
    try {
      const cached = JSON.parse(sessionStorage.getItem(cacheKey) || 'null');
      if (cached && cached.recipient) {
        const accessError = organizerInviteError(cached.participant);
        if (accessError) {
          $('pinError').textContent = accessError;
          $('pinInput').disabled = true;
          $('revealBtn').disabled = true;
          $('revealBtn').textContent = 'Not your invitation';
        } else {
          $('participantTitle').innerHTML = `A little gift.<br><em>A lovely secret.</em>`;
          $('recipientName').textContent = cached.recipient;
          $('pinStep').classList.add('hidden'); $('giftClosed').classList.add('hidden'); $('revealResult').classList.remove('hidden');
        }
      }
    } catch { /* Ignore unavailable/corrupt session storage. */ }
  }

  function init() {
    $('names').addEventListener('input', updateNameCount);
    $('generateBtn').addEventListener('click', generateDraw);
    $('inviteList').addEventListener('click', handleInviteAction);
    $('copyAllBtn').addEventListener('click', copyAll);
    $('newDrawBtn').addEventListener('click', resetDraw);
    const envelope = parseInvitation();
    if (location.hash.startsWith('#invite=')) {
      if (envelope) renderParticipant(envelope); else showView(invalidView);
    } else {
      renderOrganizer();
    }
  }
  init();
})();