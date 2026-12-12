(() => {
  'use strict';
  const API = 'https://api.jsonbin.io/v3/b';
  const ITERATIONS = 250000;
  const encoder = new TextEncoder();
  const decoder = new TextDecoder();
  const $ = id => document.getElementById(id);
  let toastTimer;
  let eventConfig = null;
  let organizerData = null;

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
    for (let attempt = 0; attempt < 100000; attempt++) {
      const recipients = secureShuffle(participants);
      if (recipients.every((person, index) => person.id !== participants[index].id)) {
        return participants.map((giver, index) => ({ giver, recipient: recipients[index] }));
      }
    }
    throw new Error('Could not create a valid draw. Please try again.');
  }
  function newId() { return bytesToBase64Url(randomBytes(12)); }
  function normalizeNames(raw) {
    const names = raw.split(/\r?\n/).map(n => n.trim()).filter(Boolean);
    const seen = new Set();
    for (const name of names) {
      const normalized = name.normalize('NFKC').toLocaleLowerCase();
      if (seen.has(normalized)) throw new Error('Duplicate name: "' + name + '". Each participant needs a unique name.');
      seen.add(normalized);
    }
    if (names.length < 2) throw new Error('Add at least two participants to create a Secret Santa draw.');
    if (names.length > 100) throw new Error('Please keep the guest list to 100 people or fewer.');
    return names;
  }
  async function pinDigest(pin, salt) {
    const material = await crypto.subtle.importKey('raw', encoder.encode(pin), 'PBKDF2', false, ['deriveBits']);
    const bits = await crypto.subtle.deriveBits(
      { name: 'PBKDF2', salt, iterations: ITERATIONS, hash: 'SHA-256' }, material, 256
    );
    return bytesToBase64Url(new Uint8Array(bits));
  }
  async function apiRequest(url, options = {}) {
    const response = await fetch(url, options);
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(body.message || 'JSONBin request failed (' + response.status + ').');
    return body;
  }
  async function readEvent(config) {
    const response = await apiRequest(API + '/' + encodeURIComponent(config.binId) + '/latest');
    const record = response.record;
    if (!record || record.version !== 2 || !Array.isArray(record.participants)) {
      throw new Error('This Secret Santa event is invalid or uses an unsupported format.');
    }
    return record;
  }
  async function writeEvent(config, record) {
    await apiRequest(API + '/' + encodeURIComponent(config.binId), {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'X-Access-Key': config.accessKey },
      body: JSON.stringify(record)
    });
  }
  function parseEventLink() {
    const params = new URLSearchParams(location.hash.replace(/^#/, ''));
    const binId = params.get('event');
    const accessKey = params.get('write');
    if (!binId || !accessKey) return null;
    return { binId, accessKey };
  }
  function eventLink(config) {
    return location.origin + location.pathname + '#event=' +
      encodeURIComponent(config.binId) + '&write=' + encodeURIComponent(config.accessKey);
  }
  function escapeHtml(value) {
    return String(value).replace(/[&<>"']/g, ch => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
  }
  function renderOrganizer(record, config) {
    organizerData = record;
    $('setupPanel').classList.add('hidden');
    $('resultsPanel').classList.remove('hidden');
    $('commonLink').value = eventLink(config);
    const list = $('inviteList');
    list.innerHTML = '';
    record.participants.forEach(person => {
      const card = document.createElement('article');
      card.className = 'invite-card';
      card.innerHTML = '<div><div class="invite-person">' + escapeHtml(person.name) +
        '</div><div class="invite-meta">Assigned recipient: <strong>' + escapeHtml(person.recipient) +
        '</strong></div><div class="invite-meta">PIN status: <strong>' +
        (person.pinHash ? 'Created' : 'Not created yet') + '</strong></div></div>';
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
      if (!window.isSecureContext || !crypto.subtle) throw new Error('Open this site over HTTPS to use secure PIN hashing.');
      const masterKey = $('jsonbinKey').value.trim();
      const accessKey = $('jsonbinAccessKey').value.trim();
      if (!masterKey || !accessKey) throw new Error('Enter your JSONBin Master Key and the restricted Access Key with Bins Update permission.');
      const names = normalizeNames($('names').value);
      const participants = names.map(name => ({ id: newId(), name }));
      const draw = createDerangement(participants);
      const eventName = $('eventName').value.trim() || 'Secret Santa';
      const record = {
        version: 2,
        eventName,
        createdAt: new Date().toISOString(),
        participants: draw.map(pair => ({
          id: pair.giver.id,
          name: pair.giver.name,
          recipient: pair.recipient.name,
          pinSalt: null,
          pinHash: null
        }))
      };
      const response = await apiRequest(API, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Master-Key': masterKey,
          'X-Bin-Private': 'false',
          'X-Bin-Name': 'Secret Santa - ' + eventName.slice(0, 80)
        },
        body: JSON.stringify(record)
      });
      const binId = response.metadata && response.metadata.id;
      if (!binId) throw new Error('JSONBin created a response without a bin ID.');
      const config = { binId, accessKey };
      const link = eventLink(config);
      history.replaceState(null, '', link);
      $('jsonbinKey').value = '';
      renderOrganizer(record, config);
      $('resultsPanel').scrollIntoView({ behavior: 'smooth', block: 'start' });
      showToast('Shared draw created successfully.');
    } catch (err) {
      error.textContent = err.message || 'Something went wrong. Please try again.';
    } finally {
      button.disabled = false;
      button.innerHTML = '<span>Shuffle the magic</span><span class="button-sparkle">✧</span>';
    }
  }
  async function refreshOrganizer() {
    if (!eventConfig) return;
    const button = $('refreshBtn');
    button.disabled = true;
    try {
      const record = await readEvent(eventConfig);
      renderOrganizer(record, eventConfig);
      showToast('Participant registrations refreshed.');
    } catch (err) {
      showToast(err.message || 'Could not refresh the event.');
    } finally {
      button.disabled = false;
    }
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
  async function revealAssignment() {
    const error = $('pinError');
    error.textContent = '';
    const name = $('participantName').value.trim();
    const pin = $('pinInput').value;
    const confirmation = $('pinConfirm').value;
    if (!name) { error.textContent = 'Enter your full name.'; return; }
    if (pin.length < 6 || pin.length > 128) { error.textContent = 'Choose a PIN between 6 and 128 characters.'; return; }
    const button = $('revealBtn');
    button.disabled = true;
    button.textContent = 'Checking your surprise…';
    try {
      const record = await readEvent(eventConfig);
      const person = record.participants.find(p => p.name.normalize('NFKC').toLocaleLowerCase() === name.normalize('NFKC').toLocaleLowerCase());
      if (!person) throw new Error('That name is not on the guest list. Check the spelling with your organizer.');
      const saltBytes = person.pinSalt ? Uint8Array.from(atob(person.pinSalt.replace(/-/g,'+').replace(/_/g,'/') + '='.repeat((4-person.pinSalt.length%4)%4)), c => c.charCodeAt(0)) : null;
      if (person.pinHash) {
        const digest = await pinDigest(pin, saltBytes);
        if (digest !== person.pinHash) throw new Error('That PIN is incorrect. Try again.');
      } else {
        if (pin !== confirmation) throw new Error('Your PIN entries do not match.');
        const salt = randomBytes(16);
        person.pinSalt = bytesToBase64Url(salt);
        person.pinHash = await pinDigest(pin, salt);
        await writeEvent(eventConfig, record);
        const verified = await readEvent(eventConfig);
        const saved = verified.participants.find(p => p.id === person.id);
        if (!saved || saved.pinHash !== person.pinHash) throw new Error('Your PIN could not be saved. Please try again.');
      }
      $('participantTitle').innerHTML = 'A little gift.<br><em>A lovely secret.</em>';
      $('participantIntro').textContent = 'Your surprise is ready. Keep it under wraps!';
      $('recipientName').textContent = person.recipient;
      $('pinStep').classList.add('hidden');
      $('giftClosed').classList.add('hidden');
      $('revealResult').classList.remove('hidden');
    } catch (err) {
      error.textContent = err.message || 'Could not verify your PIN. Please try again.';
      button.disabled = false;
      button.innerHTML = 'Set my PIN & unwrap <span>→</span>';
    }
  }
  function renderParticipant(config) {
    eventConfig = config;
    showView(participantView);
    $('pinInput').value = '';
    $('pinConfirm').value = '';
    $('participantName').value = '';
    $('pinError').textContent = '';
    $('pinStep').classList.remove('hidden');
    $('giftClosed').classList.remove('hidden');
    $('revealResult').classList.add('hidden');
    $('revealBtn').disabled = false;
    $('revealBtn').onclick = revealAssignment;
    $('pinInput').onkeydown = event => { if (event.key === 'Enter') revealAssignment(); };
    $('pinConfirm').onkeydown = event => { if (event.key === 'Enter') revealAssignment(); };
  }
  function init() {
    $('names').addEventListener('input', () => {
      const count = $('names').value.split(/\r?\n/).map(n => n.trim()).filter(Boolean).length;
      $('nameCount').textContent = count + ' ' + (count === 1 ? 'person' : 'people');
    });
    $('generateBtn').addEventListener('click', generateDraw);
    $('copyLinkBtn').addEventListener('click', () => $('commonLink').value && copyText($('commonLink').value, 'Common participant link copied.'));
    $('refreshBtn').addEventListener('click', refreshOrganizer);
    $('newDrawBtn').addEventListener('click', () => {
      if (!confirm('Start a completely new draw? The existing shared bin will remain on JSONBin, but this page will start over.')) return;
      history.replaceState(null, '', location.pathname);
      eventConfig = null;
      organizerData = null;
      $('resultsPanel').classList.add('hidden');
      $('setupPanel').classList.remove('hidden');
      $('jsonbinKey').value = '';
      $('jsonbinAccessKey').value = '';
      $('names').value = '';
      $('setupError').textContent = '';
    });
    const config = parseEventLink();
    if (config) renderParticipant(config);
    else {
      showView(organizerView);
      $('setupPanel').classList.remove('hidden');
      $('resultsPanel').classList.add('hidden');
      $('nameCount').textContent = '0 people';
    }
  }
  init();
})();