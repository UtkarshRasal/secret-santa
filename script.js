(() => {
  'use strict';
  const API = 'https://api.jsonbin.io/v3/b';
  const STORAGE_KEY = 'secret-santa-jsonbin-organizer-v1';
  const PBKDF2_ITERATIONS = 250000;
  const encoder = new TextEncoder();
  const $ = id => document.getElementById(id);
  let toastTimer;

  const organizerView = $('organizerView');
  const participantView = $('participantView');
  const invalidView = $('invalidView');

  function toast(message) {
    const el = $('toast'); el.textContent = message; el.classList.add('show');
    clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), 2600);
  }
  function showView(view) {
    [organizerView, participantView, invalidView].forEach(v => v.classList.add('hidden'));
    view.classList.remove('hidden');
  }
  function bytesToBase64Url(bytes) {
    let binary = ''; bytes.forEach(b => binary += String.fromCharCode(b));
    return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
  }
  function randomBytes(length) { const b = new Uint8Array(length); crypto.getRandomValues(b); return b; }
  function randomInt(max) {
    const limit = Math.floor(0x100000000 / max) * max; const a = new Uint32Array(1); let n;
    do { crypto.getRandomValues(a); n = a[0]; } while (n >= limit);
    return n % max;
  }
  function shuffle(items) {
    const result = [...items];
    for (let i = result.length - 1; i > 0; i--) { const j = randomInt(i + 1); [result[i], result[j]] = [result[j], result[i]]; }
    return result;
  }
  function createDerangement(participants) {
    for (let attempt = 0; attempt < 100000; attempt++) {
      const recipients = shuffle(participants);
      if (recipients.every((p, i) => p.id !== participants[i].id))
        return participants.map((giver, i) => ({ id: giver.id, name: giver.name, recipient: recipients[i].name, pinSalt: null, pinHash: null }));
    }
    throw new Error('Could not create a valid draw. Please try again.');
  }
  function normalizeName(name) { return name.normalize('NFKC').trim().toLocaleLowerCase(); }
  function normalizeNames(raw) {
    const names = raw.split(/\r?\n/).map(n => n.trim()).filter(Boolean);
    const seen = new Set();
    for (const name of names) {
      const key = normalizeName(name);
      if (seen.has(key)) throw new Error('Duplicate name: “' + name + '”. Each participant needs a unique name.');
      seen.add(key);
    }
    if (names.length < 2) throw new Error('Add at least two participants to create a draw.');
    if (names.length > 100) throw new Error('Please keep the guest list to 100 people or fewer.');
    return names;
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
  async function request(url, options = {}) {
    const response = await fetch(url, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || 'JSONBin request failed (' + response.status + ').');
    return body;
  }
  async function readEvent(id) {
    const result = await request(API + '/' + encodeURIComponent(id) + '/latest');
    if (!result.record || result.record.app !== 'secret-santa-lite') throw new Error('This Secret Santa event was not found.');
    return result.record;
  }
  async function writeEvent(id, record) {
    // Public bins permit updates by bin ID. No master key is exposed to participants.
    return request(API + '/' + encodeURIComponent(id), {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(record)
    });
  }
  async function hashPin(pin, salt) {
    const material = await crypto.subtle.importKey('raw', encoder.encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: PBKDF2_ITERATIONS, hash: 'SHA-256' }, material, 256);
    return new Uint8Array(bits);
  }
  function equalBytes(a, b) {
    if (a.length !== b.length) return false;
    let diff = 0; for (let i = 0; i < a.length; i++) diff |= a[i] ^ b[i];
    return diff === 0;
  }
  function updateCount() {
    const count = $('names').value.split(/\r?\n/).map(n => n.trim()).filter(Boolean).length;
    $('nameCount').textContent = count + ' ' + (count === 1 ? 'person' : 'people');
  }
  function currentAdmin() {
    try { return JSON.parse(localStorage.getItem(STORAGE_KEY) || 'null'); } catch { return null; }
  }
  function renderAdmin(record, id) {
    showView(organizerView);
    $('setupPanel').classList.add('hidden'); $('resultsPanel').classList.remove('hidden');
    $('commonLink').value = location.origin + location.pathname + '#event=' + encodeURIComponent(id);
    const list = $('inviteList'); list.innerHTML = '';
    record.participants.forEach(p => {
      const card = document.createElement('article'); card.className = 'invite-card';
      card.innerHTML = '<div><div class="invite-person">' + escapeHtml(p.name) + '</div><div class="invite-meta">Assigned recipient: <strong>' + escapeHtml(p.recipient) + '</strong></div></div><div class="invite-actions"><span class="registration-status ' + (p.pinHash ? 'registered' : '') + '">' + (p.pinHash ? 'PIN created' : 'Awaiting PIN') + '</span></div>';
      list.appendChild(card);
    });
  }
  async function refreshAdmin() {
    const admin = currentAdmin(); if (!admin) return;
    try { const record = await readEvent(admin.id); renderAdmin(record, admin.id); }
    catch (err) { $('setupError').textContent = err.message; }
  }
  async function generateDraw() {
    const error = $('setupError'); error.textContent = '';
    const button = $('generateBtn'); button.disabled = true; button.textContent = 'Preparing the magic…';
    try {
      if (!window.isSecureContext || !crypto.subtle) throw new Error('Secure browser encryption is unavailable. Use the HTTPS GitHub Pages link.');
      const key = $('jsonbinKey').value.trim();
      if (!key) throw new Error('Paste your JSONBin master key to create the shared event.');
      const names = normalizeNames($('names').value);
      const people = names.map(name => ({ id: bytesToBase64Url(randomBytes(12)), name }));
      const participants = createDerangement(people);
      const record = {
        app: 'secret-santa-lite', version: 2, eventName: $('eventName').value.trim() || 'Secret Santa',
        createdAt: new Date().toISOString(), participants
      };
      const result = await request(API, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Master-Key': key, 'X-Bin-Private': 'false', 'X-Bin-Name': 'Secret Santa - ' + record.eventName.slice(0, 80) },
        body: JSON.stringify(record)
      });
      const id = result.metadata && (result.metadata.id || result.metadata.parentId);
      if (!id) throw new Error('JSONBin created a record but did not return its bin ID. Check your JSONBin dashboard.');
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ id }));
      $('jsonbinKey').value = '';
      renderAdmin(record, id);
      toast('Your shared Secret Santa event is ready!');
    } catch (err) { error.textContent = err.message || 'Something went wrong. Please try again.'; }
    finally { button.disabled = false; button.innerHTML = '<span>Shuffle the magic</span><span class="button-sparkle">✧</span>'; }
  }
  async function copyText(text, message) {
    try { await navigator.clipboard.writeText(text); toast(message); }
    catch {
      const input = document.createElement('textarea'); input.value = text; document.body.appendChild(input); input.select();
      const ok = document.execCommand('copy'); input.remove(); toast(ok ? message : 'Copy failed. Please copy manually.');
    }
  }
  async function registerOrReveal() {
    const error = $('pinError'); error.textContent = '';
    const button = $('revealBtn'); button.disabled = true; button.textContent = 'Checking your surprise…';
    try {
      const name = $('participantName').value.trim();
      const pin = $('pinInput').value;
      const confirm = $('pinConfirm').value;
      if (!name) throw new Error('Enter your full name.');
      if (pin.length < 8) throw new Error('Choose a PIN with at least 8 characters.');
      const id = new URLSearchParams(location.hash.slice(1)).get('event');
      if (!id) throw new Error('The shared event link is incomplete.');
      const record = await readEvent(id);
      const participant = record.participants.find(p => normalizeName(p.name) === normalizeName(name));
      if (!participant) throw new Error('That name is not on the guest list. Check the spelling with your organizer.');
      if (!participant.pinHash) {
        if (pin !== confirm) throw new Error('Your PIN entries do not match.');
        const salt = randomBytes(16);
        const hash = await hashPin(pin, salt);
        // Re-read immediately before writing so we don't overwrite another participant's registration.
        const latest = await readEvent(id);
        const latestPerson = latest.participants.find(p => p.id === participant.id);
        if (!latestPerson) throw new Error('Your participant record could not be found.');
        if (latestPerson.pinHash) {
          if (!equalBytes(await hashPin(pin, Uint8Array.from(atob(latestPerson.pinSalt), c => c.charCodeAt(0))), Uint8Array.from(atob(latestPerson.pinHash), c => c.charCodeAt(0))))
            throw new Error('A PIN has already been created for this name. Enter the PIN you originally chose.');
        } else {
          latestPerson.pinSalt = btoa(String.fromCharCode(...salt));
          latestPerson.pinHash = btoa(String.fromCharCode(...hash));
          await writeEvent(id, latest);
        }
      } else {
        const salt = Uint8Array.from(atob(participant.pinSalt), c => c.charCodeAt(0));
        const expected = Uint8Array.from(atob(participant.pinHash), c => c.charCodeAt(0));
        if (!equalBytes(await hashPin(pin, salt), expected)) throw new Error('That PIN is not correct. Try again.');
      }
      // Fetch again after a first-time registration to avoid showing a result if the write failed.
      const verified = await readEvent(id);
      const saved = verified.participants.find(p => p.id === participant.id);
      if (!saved || !saved.pinHash) throw new Error('Your PIN could not be saved. Please try again.');
      const salt = Uint8Array.from(atob(saved.pinSalt), c => c.charCodeAt(0));
      const expected = Uint8Array.from(atob(saved.pinHash), c => c.charCodeAt(0));
      if (!equalBytes(await hashPin(pin, salt), expected)) throw new Error('A PIN was already registered for this name. Enter that PIN to continue.');
      $('participantTitle').innerHTML = 'A little gift.<br><em>A lovely secret.</em>';
      $('recipientName').textContent = saved.recipient;
      $('pinStep').classList.add('hidden'); $('giftClosed').classList.add('hidden'); $('revealResult').classList.remove('hidden');
    } catch (err) { error.textContent = err.message || 'Could not load your assignment. Please try again.'; }
    finally { button.disabled = false; button.innerHTML = 'Set my PIN & unwrap <span>→</span>'; }
  }
  async function initParticipant(id) {
    showView(participantView);
    $('pinConfirm').classList.remove('hidden');
    try {
      const record = await readEvent(id);
      $('participantTitle').innerHTML = 'The magic<br><em>is waiting.</em>';
      $('participantIntro').textContent = record.eventName + ' — enter your full name and create a PIN, or use your existing PIN.';
      $('pinError').textContent = '';
    } catch (err) { showView(invalidView); }
  }
  function renderHome() {
    const admin = currentAdmin();
    if (admin && admin.id) { refreshAdmin(); return; }
    showView(organizerView);
    $('setupPanel').classList.remove('hidden'); $('resultsPanel').classList.add('hidden');
    updateCount();
  }
  function init() {
    $('names').addEventListener('input', updateCount);
    $('generateBtn').addEventListener('click', generateDraw);
    $('copyLinkBtn').addEventListener('click', () => $('commonLink').value && copyText($('commonLink').value, 'Common link copied!'));
    $('refreshBtn').addEventListener('click', refreshAdmin);
    $('newDrawBtn').addEventListener('click', () => {
      if (!confirm('Start a new draw? The existing shared event will remain accessible to people who already have its link.')) return;
      localStorage.removeItem(STORAGE_KEY); $('resultsPanel').classList.add('hidden'); $('setupPanel').classList.remove('hidden'); $('names').value = ''; $('setupError').textContent = ''; updateCount();
    });
    $('revealBtn').addEventListener('click', registerOrReveal);
    $('pinInput').addEventListener('keydown', e => { if (e.key === 'Enter') registerOrReveal(); });
    const params = new URLSearchParams(location.hash.slice(1));
    const id = params.get('event');
    if (id) initParticipant(id); else renderHome();
  }
  init();
})();