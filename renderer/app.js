// ─────────────────────────────────────────────────────────────
//  app.js – Oberfläche: Buttons, Einstellungen, Hotkeys
// ─────────────────────────────────────────────────────────────
import { AudioEngine } from './audio-engine.js';
import { initEditor, openEditor } from './editor.js';
import { SystemCapture } from './system-capture.js';
import { encodeWav, findSound, trimBuffer } from './dsp.js';

const $ = (id) => document.getElementById(id);
const engine = new AudioEngine();

// ── Sound-Speicher ───────────────────────────────────────────
// Entpackte Sounds brauchen viel RAM (1 Minute Stereo ≈ 23 MB).
// Deshalb: Mono-Sounds nur einkanalig speichern und eine Obergrenze einhalten.
// Was nicht mehr reinpasst, wird beim ersten Abspielen geladen (dauert nur Millisekunden).
const CACHE_BUDGET = 96 * 1024 * 1024; // 96 MB ≈ 8 Min. Mono / 4 Min. Stereo

function bufferBytes(b) {
  return b ? b.length * b.numberOfChannels * 4 : 0;
}

// Stereo-Sound, dessen beide Kanäle gleich sind → als Mono speichern (halber Speicher)
function toMonoIfSame(buffer) {
  if (buffer.numberOfChannels !== 2) return buffer;
  const L = buffer.getChannelData(0), R = buffer.getChannelData(1);
  for (let i = 0; i < L.length; i++) {
    if (Math.abs(L[i] - R[i]) > 1e-4) return buffer;
  }
  const mono = new AudioBuffer({ numberOfChannels: 1, length: buffer.length, sampleRate: buffer.sampleRate });
  mono.copyToChannel(L, 0);
  return mono;
}

const buffers = {
  map: new Map(), // padId → AudioBuffer (Reihenfolge = zuletzt benutzt am Ende)
  bytes: 0,
  has(id) { return this.map.has(id); },
  get(id) {
    const b = this.map.get(id);
    if (b !== undefined) { this.map.delete(id); this.map.set(id, b); }
    return b;
  },
  set(id, buffer) {
    this.delete(id);
    const b = buffer ? toMonoIfSame(buffer) : null;
    this.map.set(id, b);
    this.bytes += bufferBytes(b);
    this.evict(id);
    return b;
  },
  delete(id) {
    if (!this.map.has(id)) return;
    this.bytes -= bufferBytes(this.map.get(id));
    this.map.delete(id);
  },
  // Am längsten nicht benutzte Sounds wieder freigeben (nie den gerade spielenden)
  evict(keep) {
    for (const id of this.map.keys()) {
      if (this.bytes <= CACHE_BUDGET) break;
      if (id !== keep && !engine.isPlaying(id)) this.delete(id);
    }
  },
  full() { return this.bytes >= CACHE_BUDGET; }
};

const DEFAULTS = {
  devices: {
    mic: { id: 'default', label: '' },
    call: { id: '', label: '' },
    monitor: { id: 'default', label: '' }
  },
  micVolume: 1,
  micMuted: false,
  noise: 'rnnoise',
  soundsVolume: 0.8,
  monitorEnabled: true,
  monitorVolume: 0.6,
  duckEnabled: true,
  duckLevel: 0.4,
  stopHotkey: '',
  replayEnabled: false,
  replaySeconds: 30,
  replayHotkey: '',
  pads: [] // { id, file, source, edit, name, volume, hotkey }
};

let config = structuredClone(DEFAULTS);

// ── Speichern (kurz verzögert, damit Schieberegler nicht 100× speichern) ──
let saveTimer = null;
function save() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => window.api.saveConfig(config), 300);
}

// ── Geräte ───────────────────────────────────────────────────
async function listDevices() {
  const all = await navigator.mediaDevices.enumerateDevices();
  return {
    inputs: all.filter((d) => d.kind === 'audioinput' && d.deviceId !== 'communications'),
    outputs: all.filter((d) => d.kind === 'audiooutput' && d.deviceId !== 'communications')
  };
}

// Gespeichertes Gerät wiederfinden: erst über die ID, dann über den Namen
function findDevice(list, saved) {
  return list.find((d) => d.deviceId === saved.id) ||
         (saved.label && list.find((d) => d.label === saved.label)) || null;
}

function fillSelect(select, list, selectedId, emptyText) {
  select.innerHTML = '';
  if (emptyText) select.add(new Option(emptyText, ''));
  for (const d of list) {
    const label = d.deviceId === 'default' ? `Windows-Standard (${d.label.replace(/^Default - |^Standard - /, '')})` : d.label;
    select.add(new Option(label || 'Unbekanntes Gerät', d.deviceId));
  }
  select.value = selectedId ?? '';
}

async function refreshDevices() {
  const { inputs, outputs } = await listDevices();
  const d = config.devices;

  const mic = findDevice(inputs, d.mic) || inputs.find((x) => x.deviceId === 'default') || inputs[0];
  let call = findDevice(outputs, d.call);
  // Beim ersten Start automatisch VB-Cable auswählen
  if (!call && !d.call.id) call = outputs.find((x) => /CABLE Input/i.test(x.label) && x.deviceId !== 'default');
  const monitor = findDevice(outputs, d.monitor) || outputs.find((x) => x.deviceId === 'default') || outputs[0];

  // Kopfhörer-Liste ohne VB-Cable, Call-Liste mit allen Ausgängen
  fillSelect($('micSelect'), inputs, mic?.deviceId);
  fillSelect($('callSelect'), outputs, call?.deviceId ?? '', '— kein Call-Ausgang —');
  fillSelect($('monitorSelect'), outputs.filter((x) => !/CABLE/i.test(x.label)), monitor?.deviceId);

  const cableInstalled = outputs.some((x) => /CABLE Input/i.test(x.label));
  // Ist CABLE Input als Windows-Standard eingestellt? Dann landet der komplette
  // PC-Sound (z. B. Spiele) im Call. Die Einträge "default"/"communications" zeigen das.
  const all = await navigator.mediaDevices.enumerateDevices();
  const cableIsDefault = all.some((x) => x.kind === 'audiooutput' &&
    ['default', 'communications'].includes(x.deviceId) && /CABLE/i.test(x.label));
  return { mic, call, monitor, cableInstalled, cableIsDefault };
}

function deviceInfo(select) {
  const opt = select.selectedOptions[0];
  return { id: select.value, label: opt ? opt.textContent : '' };
}

// ── Engine (neu) starten ─────────────────────────────────────
let restarting = Promise.resolve();
function restartEngine() {
  restarting = restarting.then(async () => {
    const callId = $('callSelect').value || null;
    const warnings = await engine.start({
      micId: $('micSelect').value,
      callId,
      monitorId: $('monitorSelect').value,
      ...levelSettings()
    });
    showWarnings(warnings, callId);
    renderPads();
  });
  return restarting;
}

function levelSettings() {
  return {
    noise: config.noise,
    micVolume: config.micVolume,
    micMuted: config.micMuted,
    soundsVolume: config.soundsVolume,
    monitorEnabled: config.monitorEnabled,
    monitorVolume: config.monitorVolume,
    duckEnabled: config.duckEnabled,
    duckLevel: config.duckLevel
  };
}

let cableInstalled = true;
let cableIsDefault = false;
let lastEngineWarnings = [];

function applyDeviceState(found) {
  cableInstalled = found.cableInstalled;
  cableIsDefault = found.cableIsDefault;
}

function showWarnings(list = lastEngineWarnings, callId = $('callSelect').value || null) {
  lastEngineWarnings = list;
  const box = $('warnings');
  const msgs = list.map((text) => ({ text }));
  const micLabel = $('micSelect').selectedOptions[0]?.textContent || '';

  if (!cableInstalled) {
    msgs.unshift({
      text: 'VB-Cable wurde nicht gefunden. Bitte installieren (als Administrator, nur einmal „Install Driver“) und den PC neu starten.',
      button: ['VB-Cable herunterladen', () => window.api.openVbCable()]
    });
  } else if (!callId) {
    msgs.unshift({ text: 'Kein Call-Ausgang gewählt – bitte „CABLE Input“ auswählen.' });
  }
  if (cableIsDefault) {
    msgs.push({
      text: '„CABLE Input“ ist als Windows-Standardgerät eingestellt. Dann hören die anderen im Call deinen kompletten PC-Sound (z. B. Spiele). ' +
            'Lösung: Windows-Taste + R → mmsys.cpl → Rechtsklick auf dein Headset → „Als Standardgerät“ und „Als Standardkommunikationsgerät festlegen“.'
    });
  }
  if (/CABLE/i.test(micLabel)) {
    msgs.push({ text: 'Als Mikrofon ist „CABLE Output“ gewählt. Das erzeugt eine Rückkopplung – bitte dein echtes Mikrofon auswählen.' });
  } else if (/stereo ?mix|was sie hören|what u hear|wave out/i.test(micLabel)) {
    msgs.push({ text: 'Als Mikrofon ist „Stereomix“ gewählt. Dann geht dein kompletter PC-Sound in den Call – bitte dein echtes Mikrofon auswählen.' });
  }

  box.innerHTML = '';
  for (const m of msgs) {
    const div = document.createElement('div');
    div.className = 'warning';
    div.textContent = m.text;
    if (m.button) {
      const btn = document.createElement('button');
      btn.textContent = m.button[0];
      btn.addEventListener('click', m.button[1]);
      div.appendChild(btn);
    }
    box.appendChild(div);
  }
}

// ── Einstellungs-Regler verbinden ────────────────────────────
function bindSlider(key, format = (v) => Math.round(v * 100) + ' %') {
  const input = $(key);
  const out = $(key + 'Out');
  input.value = config[key];
  out.textContent = format(config[key]);
  input.addEventListener('input', () => {
    config[key] = Number(input.value);
    out.textContent = format(config[key]);
    engine.applyLevels(levelSettings());
    save();
  });
}

function bindCheckbox(key) {
  const input = $(key);
  input.checked = config[key];
  input.addEventListener('change', () => {
    config[key] = input.checked;
    engine.applyLevels(levelSettings());
    save();
  });
}

function bindDeviceSelect(id, key) {
  $(id).addEventListener('change', () => {
    config.devices[key] = deviceInfo($(id));
    save();
    restartEngine();
  });
}

// ── Sound-Buttons ────────────────────────────────────────────
async function loadBuffer(pad) {
  if (buffers.has(pad.id)) return buffers.get(pad.id);
  try {
    const data = await window.api.readSound(pad.file);
    return buffers.set(pad.id, await engine.decode(data));
  } catch (err) {
    console.error('Sound konnte nicht geladen werden', pad, err);
    buffers.set(pad.id, null);
    return null;
  }
}

async function triggerPad(pad) {
  if (engine.isPlaying(pad.id)) {
    engine.stopPad(pad.id);
    return;
  }
  const buffer = await loadBuffer(pad);
  if (!buffer) {
    alert(`„${pad.name}“ konnte nicht abgespielt werden (Datei defekt oder Format nicht unterstützt).`);
    return;
  }
  engine.play(pad.id, buffer, pad.volume);
}

function renderPads() {
  const grid = $('grid');
  grid.innerHTML = '';
  $('empty').style.display = config.pads.length ? 'none' : 'flex';
  const tpl = $('padTemplate');

  for (const pad of config.pads) {
    const el = tpl.content.firstElementChild.cloneNode(true);
    el.dataset.id = pad.id;
    el.classList.toggle('playing', engine.isPlaying(pad.id));

    el.querySelector('.play').addEventListener('click', () => triggerPad(pad));

    const name = el.querySelector('.name');
    name.value = pad.name;
    name.addEventListener('change', () => { pad.name = name.value.trim() || 'Sound'; save(); });
    name.addEventListener('keydown', (e) => { if (e.key === 'Enter') name.blur(); });

    const vol = el.querySelector('.volume');
    vol.value = pad.volume;
    vol.addEventListener('input', () => { pad.volume = Number(vol.value); save(); });

    const hk = el.querySelector('.hotkey');
    hk.textContent = '⌨ ' + (pad.hotkey ? prettyHotkey(pad.hotkey) : '–');
    hk.classList.toggle('set', !!pad.hotkey);
    hk.addEventListener('click', async () => {
      const acc = await captureHotkey();
      if (acc === undefined) return;
      pad.hotkey = acc;
      await applyHotkeys(acc);
      save();
      renderPads();
    });

    el.querySelector('.edit').addEventListener('click', () => editPad(pad));

    el.querySelector('.delete').addEventListener('click', async () => {
      if (!confirm(`„${pad.name}“ wirklich entfernen?`)) return;
      engine.stopPad(pad.id);
      config.pads = config.pads.filter((p) => p !== pad);
      buffers.delete(pad.id);
      await window.api.deleteSound(pad.file);
      if (pad.source && pad.source !== pad.file) await window.api.deleteSound(pad.source);
      await applyHotkeys();
      save();
      renderPads();
    });

    grid.appendChild(el);
  }
}

engine.onPadStateChange = (padId, playing) => {
  document.querySelector(`.pad[data-id="${padId}"]`)?.classList.toggle('playing', playing);
};

function addPads(imported) {
  for (const s of imported) {
    config.pads.push({ id: s.id, file: s.file, name: s.name, volume: 1, hotkey: '' });
  }
  if (imported.length) {
    save();
    renderPads();
  }
}

// ── Editor: bestehende Sounds bearbeiten / neue Clips anlegen ──
let editorOpen = false;

async function editPad(pad) {
  if (editorOpen) return;
  editorOpen = true;
  try {
    const bytes = await window.api.readSound(pad.source || pad.file);
    const result = await openEditor({ name: pad.name, bytes, edit: pad.edit });
    if (!result) return;
    const file = await window.api.saveSoundData(encodeWav(result.rendered), 'wav');
    if (!pad.source) pad.source = pad.file;            // Original bleibt erhalten
    else if (pad.file !== pad.source) await window.api.deleteSound(pad.file);
    pad.file = file;
    pad.edit = result.edit;
    pad.name = result.name;
    buffers.set(pad.id, result.rendered);
    save();
    renderPads();
    toast(`„${pad.name}“ gespeichert`);
  } catch (err) {
    console.error(err);
    alert('Der Sound konnte nicht geöffnet werden: ' + err.message);
  } finally {
    editorOpen = false;
  }
}

/** Neuer Clip → Editor → Button. Entweder bytes+ext (Datei/Link) oder buffer (Aufnahme). */
async function newClip({ name, bytes, ext, buffer }) {
  if (editorOpen) return;
  editorOpen = true;
  try {
    const result = await openEditor({ name, bytes, buffer, autoTrim: true });
    if (!result) return;
    const source = bytes
      ? await window.api.saveSoundData(bytes, ext)
      : await window.api.saveSoundData(encodeWav(buffer), 'wav');
    const file = await window.api.saveSoundData(encodeWav(result.rendered), 'wav');
    const pad = { id: crypto.randomUUID(), file, source, edit: result.edit, name: result.name, volume: 1, hotkey: '' };
    config.pads.push(pad);
    buffers.set(pad.id, result.rendered);
    save();
    renderPads();
    toast(`„${pad.name}“ hinzugefügt`);
  } catch (err) {
    console.error(err);
    alert('Der Sound konnte nicht geladen werden: ' + err.message);
  } finally {
    editorOpen = false;
  }
}

function timeLabel() {
  return new Date().toLocaleTimeString('de-DE', { hour: '2-digit', minute: '2-digit' });
}

// ── Kleine Meldung unten im Fenster ──
let toastTimer = null;
function toast(text) {
  const el = $('toast');
  el.textContent = text;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
}

// ── Systemsound: Aufnahme & Replay ──
const capture = new SystemCapture();
let recordTimer = null;

// Wird von main.js "wie ein Klick" aufgerufen (Windows verlangt das für Systemsound)
// Gibt bei Fehlern einen Text zurück (Fehler-Objekte kommen über diesen Weg nicht lesbar an)
window.__gesture = async (action) => {
  try {
    if (action === 'capture') await capture.start();
    return '';
  } catch (err) {
    console.error(err);
    return `${err.name || 'Fehler'}: ${err.message}`;
  }
};

async function ensureCapture() {
  if (capture.running) return;
  let reason = '';
  try {
    reason = await window.api.runWithGesture('capture');
  } catch (err) {
    console.error(err);
    reason = err.message;
  }
  if (reason || !capture.running) {
    throw new Error('Der PC-Sound kann nicht aufgenommen werden.\n\nGrund: ' + (reason || 'unbekannt'));
  }
  capture.setReplaySeconds(config.replayEnabled ? config.replaySeconds : 0);
}

capture.onStopped = () => {
  if (capture.recording || recordTimer) finishRecording(true);
};

async function toggleRecording() {
  if (capture.recording) return finishRecording(true);
  try {
    await ensureCapture();
  } catch (err) {
    alert(err.message);
    return;
  }
  capture.startRecording();
  const started = Date.now();
  const btn = $('recordBtn');
  btn.classList.add('recording');
  const tick = () => {
    const s = Math.floor((Date.now() - started) / 1000);
    btn.textContent = `⏹ Stopp ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  };
  tick();
  recordTimer = setInterval(tick, 500);
  capture.onMaxLength = () => finishRecording(true);
}

async function finishRecording(openInEditor) {
  clearInterval(recordTimer);
  recordTimer = null;
  const btn = $('recordBtn');
  btn.classList.remove('recording');
  btn.textContent = '⏺ Aufnehmen';
  const buffer = capture.recording ? capture.stopRecording() : null;
  if (!config.replayEnabled) capture.stop();
  if (!openInEditor) return;
  if (!buffer || !findSound(buffer, -60)) {
    toast('Die Aufnahme war still. Läuft gerade Ton am PC?');
    return;
  }
  newClip({ name: 'Aufnahme ' + timeLabel(), buffer });
}

async function setReplay(enabled) {
  config.replayEnabled = enabled;
  $('replayEnabled').checked = enabled;
  save();
  if (enabled) {
    try {
      await ensureCapture();
      capture.setReplaySeconds(config.replaySeconds);
    } catch (err) {
      config.replayEnabled = false;
      $('replayEnabled').checked = false;
      save();
      toast(err.message);
    }
  } else {
    capture.setReplaySeconds(0);
    if (!capture.recording) capture.stop();
  }
}

function getReplayBuffer() {
  if (!config.replayEnabled || !capture.running) {
    toast('Der Replay-Puffer ist aus. Schalte ihn links unter „Aufnahme & Replay“ ein.');
    return null;
  }
  const buffer = capture.getReplay();
  if (!buffer || !findSound(buffer, -60)) {
    toast('Im Replay-Puffer ist nur Stille.');
    return null;
  }
  return buffer;
}

function openReplay() {
  const buffer = getReplayBuffer();
  if (buffer) newClip({ name: 'Replay ' + timeLabel(), buffer });
}

// Per Hotkey: sofort als Button speichern, ohne Editor (z. B. mitten im Spiel)
async function quickSaveReplay() {
  const buffer = getReplayBuffer();
  if (!buffer) return;
  const found = findSound(buffer);
  const clip = found ? trimBuffer(buffer, found.start, found.end) : buffer;
  const file = await window.api.saveSoundData(encodeWav(clip), 'wav');
  const pad = { id: crypto.randomUUID(), file, source: file, name: 'Replay ' + timeLabel(), volume: 1, hotkey: '' };
  config.pads.push(pad);
  buffers.set(pad.id, clip);
  save();
  renderPads();
  toast(`Replay gespeichert als „${pad.name}“. Mit ✎ zuschneiden.`);
}

// ── Links ──
const LINK_ERRORS = {
  STREAMSITE: 'Videos von YouTube, TikTok & Co. lassen sich nicht direkt laden. Spiel das Video ab und nutze „⏺ Aufnehmen“ (oder den Replay-Puffer).',
  NOAUDIO: 'Unter diesem Link wurde keine Audiodatei gefunden.',
  TOOBIG: 'Die Datei ist größer als 50 MB.',
  BADURL: 'Das ist kein gültiger Link (er muss mit http:// oder https:// beginnen).'
};

function openLinkDialog(prefill = '') {
  $('linkDialog').hidden = false;
  $('linkInput').value = prefill;
  $('linkStatus').textContent = '';
  $('linkInput').focus();
  if (prefill) loadLink();
}

function closeLinkDialog() {
  $('linkDialog').hidden = true;
}

async function loadLink() {
  const url = $('linkInput').value.trim();
  if (!url) return;
  const status = $('linkStatus');
  status.textContent = 'Wird geladen …';
  $('linkLoad').disabled = true;
  try {
    const result = await window.api.fetchAudio(url);
    closeLinkDialog();
    newClip({ name: result.name, bytes: result.data, ext: result.ext });
  } catch (err) {
    const code = Object.keys(LINK_ERRORS).find((k) => err.message.includes(k));
    status.textContent = code ? LINK_ERRORS[code] : 'Fehler beim Laden: ' + err.message.replace(/^.*Error: /, '');
  } finally {
    $('linkLoad').disabled = false;
  }
}

// ── Drag & Drop ──────────────────────────────────────────────
let dragDepth = 0;
window.addEventListener('dragenter', (e) => {
  if (!e.dataTransfer?.types.includes('Files')) return;
  dragDepth++;
  document.body.classList.add('dragging');
});
window.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) document.body.classList.remove('dragging');
});
window.addEventListener('dragover', (e) => e.preventDefault());
window.addEventListener('drop', async (e) => {
  e.preventDefault();
  dragDepth = 0;
  document.body.classList.remove('dragging');
  const paths = [...e.dataTransfer.files].map((f) => window.api.pathForFile(f)).filter(Boolean);
  const packs = paths.filter((p) => p.toLowerCase().endsWith('.soundpack'));
  for (const p of packs) await importPack(p);
  addPads(await window.api.importSounds(paths.filter((p) => !packs.includes(p))));
});

// ── Soundpakete teilen ───────────────────────────────────────
function openPackDialog() {
  const list = $('packList');
  list.innerHTML = '';
  for (const pad of config.pads) {
    const label = document.createElement('label');
    label.className = 'check';
    const box = document.createElement('input');
    box.type = 'checkbox';
    box.checked = true;
    box.dataset.id = pad.id;
    box.addEventListener('change', updatePackAll);
    label.append(box, document.createTextNode(' ' + pad.name));
    list.appendChild(label);
  }
  if (!config.pads.length) list.textContent = 'Noch keine Sounds vorhanden.';
  $('packAll').checked = config.pads.length > 0;
  $('packStatus').textContent = '';
  $('packDialog').hidden = false;
}

function updatePackAll() {
  const boxes = [...$('packList').querySelectorAll('input')];
  $('packAll').checked = boxes.length > 0 && boxes.every((b) => b.checked);
}

async function exportPack() {
  const ids = [...$('packList').querySelectorAll('input:checked')].map((b) => b.dataset.id);
  const pads = config.pads.filter((p) => ids.includes(p.id));
  if (!pads.length) { $('packStatus').textContent = 'Bitte mindestens einen Sound auswählen.'; return; }
  $('packStatus').textContent = 'Wird exportiert …';
  try {
    const result = await window.api.exportPack(pads.map(({ name, volume, edit, file, source }) => ({ name, volume, edit, file, source })));
    if (!result) { $('packStatus').textContent = ''; return; }
    const mb = (result.bytes / 1024 / 1024).toFixed(1);
    $('packStatus').textContent = `✔ ${result.count} Sounds gespeichert (${mb} MB).` +
      (result.bytes > 10 * 1024 * 1024 ? ' Hinweis: Discord erlaubt ohne Nitro nur 10 MB – evtl. über einen Cloud-Ordner teilen.' : '');
  } catch (err) {
    console.error(err);
    $('packStatus').textContent = 'Fehler beim Exportieren: ' + err.message.replace(/^.*Error: /, '');
  }
}

async function importPack(packPath) {
  try {
    const { imported, skipped } = await window.api.importPack(packPath, config.pads.map((p) => p.file));
    for (const s of imported) config.pads.push({ id: crypto.randomUUID(), ...s, hotkey: '' });
    save();
    renderPads();
    let msg = imported.length === 1 ? '1 Sound importiert' : `${imported.length} Sounds importiert`;
    if (skipped) msg += ` (${skipped} hattest du schon)`;
    toast(msg);
    $('packDialog').hidden = true;
  } catch (err) {
    console.error(err);
    alert(err.message.includes('BADPACK')
      ? 'Diese Datei ist kein gültiges Soundpaket oder beschädigt.'
      : 'Das Paket konnte nicht importiert werden: ' + err.message.replace(/^.*Error: /, ''));
  }
}

// ── Updates (nur auf Knopfdruck) ─────────────────────────────
async function checkForUpdates() {
  const status = $('updateStatus');
  const btn = $('updateBtn');
  btn.disabled = true;
  status.textContent = 'Suche nach Updates …';
  try {
    const r = await window.api.checkUpdate();
    if (r.status === 'dev') status.textContent = 'Updates gibt es nur in der installierten Version.';
    else if (r.status === 'none') status.textContent = `✔ Du hast die neueste Version (${r.current}).`;
    else showUpdateAvailable(r.version);
  } catch (err) {
    console.error(err);
    status.textContent = 'Update-Suche fehlgeschlagen. Bist du mit dem Internet verbunden?';
  } finally {
    btn.disabled = false;
  }
}

function showUpdateAvailable(version) {
  const status = $('updateStatus');
  status.textContent = `Version ${version} ist verfügbar. `;
  const dl = document.createElement('button');
  dl.className = 'primary';
  dl.textContent = 'Herunterladen & installieren';
  dl.addEventListener('click', async () => {
    dl.disabled = true;
    status.textContent = 'Wird heruntergeladen … 0 %';
    try {
      await window.api.downloadUpdate();
      status.textContent = 'Fertig. Das Soundboard startet jetzt kurz neu …';
      setTimeout(() => window.api.installUpdate(), 1200);
    } catch (err) {
      console.error(err);
      status.textContent = 'Download fehlgeschlagen. Bitte später nochmal versuchen.';
    }
  });
  status.appendChild(dl);
}

window.api.onUpdateProgress((pct) => {
  $('updateStatus').textContent = `Wird heruntergeladen … ${pct} %`;
});

// ── Hotkeys ──────────────────────────────────────────────────
const KEY_NAMES = {
  Space: 'Space', Enter: 'Enter', Tab: 'Tab', Backspace: 'Backspace',
  ArrowUp: 'Up', ArrowDown: 'Down', ArrowLeft: 'Left', ArrowRight: 'Right',
  Home: 'Home', End: 'End', PageUp: 'PageUp', PageDown: 'PageDown', Insert: 'Insert',
  Minus: '-', Equal: '=', BracketLeft: '[', BracketRight: ']', Backslash: '\\',
  Semicolon: ';', Quote: "'", Comma: ',', Period: '.', Slash: '/', Backquote: '`',
  NumpadAdd: 'numadd', NumpadSubtract: 'numsub', NumpadMultiply: 'nummult',
  NumpadDivide: 'numdiv', NumpadDecimal: 'numdec', Pause: 'Pause', ScrollLock: 'Scrolllock'
};

// Tastendruck → Electron-Schreibweise, z. B. "Control+Alt+1" oder "num5"
function toAccelerator(e) {
  let key = null;
  const code = e.code;
  if (/^Key[A-Z]$/.test(code)) key = code.slice(3);
  else if (/^Digit\d$/.test(code)) key = code.slice(5);
  else if (/^Numpad\d$/.test(code)) key = 'num' + code.slice(6);
  else if (/^F\d{1,2}$/.test(code)) key = code;
  else if (KEY_NAMES[code]) key = KEY_NAMES[code];
  if (!key) return null; // nur Modifier gedrückt oder unbekannte Taste
  const mods = [];
  if (e.ctrlKey) mods.push('Control');
  if (e.altKey) mods.push('Alt');
  if (e.shiftKey) mods.push('Shift');
  if (e.metaKey) mods.push('Super');
  return [...mods, key].join('+');
}

function prettyHotkey(acc) {
  return acc
    .replace('Control', 'Strg')
    .replace('Super', 'Win')
    .replace(/num(\d)/, 'Num $1')
    .replace('Space', 'Leertaste');
}

// Öffnet den "Taste drücken"-Dialog. Ergebnis: Accelerator, '' (entfernen) oder undefined (abgebrochen)
function captureHotkey() {
  return new Promise((resolve) => {
    const dialog = $('hotkeyDialog');
    dialog.hidden = false;
    const onKey = (e) => {
      e.preventDefault();
      e.stopPropagation();
      let result;
      if (e.code === 'Escape') result = undefined;
      else if (e.code === 'Delete' || e.code === 'Backspace') result = '';
      else {
        result = toAccelerator(e);
        if (result === null) return; // auf richtige Taste warten
      }
      window.removeEventListener('keydown', onKey, true);
      dialog.hidden = true;
      resolve(result);
    };
    window.addEventListener('keydown', onKey, true);
  });
}

const allHotkeys = () => [config.stopHotkey, config.replayHotkey, ...config.pads.map((p) => p.hotkey)];

async function applyHotkeys(justSet) {
  const failed = await window.api.setHotkeys(allHotkeys());
  if (justSet && failed.includes(justSet)) {
    alert(`Der Hotkey ${prettyHotkey(justSet)} ist schon von Windows oder einem anderen Programm belegt. Bitte eine andere Taste wählen.`);
    for (const p of config.pads) if (p.hotkey === justSet) p.hotkey = '';
    if (config.stopHotkey === justSet) config.stopHotkey = '';
    if (config.replayHotkey === justSet) config.replayHotkey = '';
    await window.api.setHotkeys(allHotkeys());
  }
}

window.api.onHotkey((acc) => {
  if (acc === config.stopHotkey) engine.stopAll();
  if (acc === config.replayHotkey) quickSaveReplay();
  for (const pad of config.pads) if (pad.hotkey === acc) triggerPad(pad);
});

function renderHotkeyButton(id, acc) {
  const btn = $(id);
  btn.textContent = '⌨ ' + (acc ? prettyHotkey(acc) : '–');
  btn.classList.toggle('set', !!acc);
}

function renderStopHotkey() {
  renderHotkeyButton('stopHotkeyBtn', config.stopHotkey);
  renderHotkeyButton('replayHotkeyBtn', config.replayHotkey);
}

function bindHotkeyButton(id, key) {
  $(id).addEventListener('click', async () => {
    const acc = await captureHotkey();
    if (acc === undefined) return;
    config[key] = acc;
    await applyHotkeys(acc);
    renderStopHotkey();
    save();
  });
}

// ── Pegelanzeigen ────────────────────────────────────────────
function animateMeters() {
  const { mic, out } = engine.levels();
  $('micMeter').style.width = (mic * 100).toFixed(1) + '%';
  const outMeter = $('outMeter');
  outMeter.style.width = (out * 100).toFixed(1) + '%';
  outMeter.classList.toggle('hot', out > 0.9);
  requestAnimationFrame(animateMeters);
}

// ── Start ────────────────────────────────────────────────────
async function init() {
  const saved = await window.api.loadConfig();
  if (saved) config = { ...structuredClone(DEFAULTS), ...saved, devices: { ...DEFAULTS.devices, ...saved.devices } };

  // Einmal Mikrofon-Zugriff holen, sonst liefert Windows keine Gerätenamen
  try {
    const s = await navigator.mediaDevices.getUserMedia({ audio: true });
    s.getTracks().forEach((t) => t.stop());
  } catch { /* Warnung kommt später von der Engine */ }

  const found = await refreshDevices();
  applyDeviceState(found);
  config.devices.mic = deviceInfo($('micSelect'));
  config.devices.call = deviceInfo($('callSelect'));
  config.devices.monitor = deviceInfo($('monitorSelect'));

  bindSlider('micVolume');
  bindSlider('soundsVolume');
  bindSlider('monitorVolume');
  bindSlider('duckLevel');
  bindCheckbox('micMuted');
  bindCheckbox('monitorEnabled');
  bindCheckbox('duckEnabled');
  bindDeviceSelect('micSelect', 'mic');
  bindDeviceSelect('callSelect', 'call');
  bindDeviceSelect('monitorSelect', 'monitor');

  $('noise').value = config.noise;
  $('noise').addEventListener('change', () => {
    config.noise = $('noise').value;
    save();
    restartEngine();
  });

  $('addBtn').addEventListener('click', async () => addPads(await window.api.pickSounds()));
  $('stopAllBtn').addEventListener('click', () => engine.stopAll());
  bindHotkeyButton('stopHotkeyBtn', 'stopHotkey');
  bindHotkeyButton('replayHotkeyBtn', 'replayHotkey');
  renderStopHotkey();

  initEditor(engine);
  $('recordBtn').addEventListener('click', toggleRecording);
  $('replayBtn').addEventListener('click', openReplay);
  $('linkBtn').addEventListener('click', () => openLinkDialog());
  $('linkCancel').addEventListener('click', closeLinkDialog);
  $('linkLoad').addEventListener('click', loadLink);
  $('linkInput').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadLink();
    if (e.key === 'Escape') closeLinkDialog();
  });
  // Link irgendwo im Fenster mit Strg+V einfügen
  document.addEventListener('paste', (e) => {
    if (['INPUT', 'TEXTAREA'].includes(e.target.tagName) || editorOpen) return;
    const text = e.clipboardData.getData('text').trim();
    if (/^https?:\/\//i.test(text)) openLinkDialog(text);
  });

  $('replaySeconds').value = String(config.replaySeconds);
  $('replaySeconds').addEventListener('change', () => {
    config.replaySeconds = Number($('replaySeconds').value);
    if (config.replayEnabled) capture.setReplaySeconds(config.replaySeconds);
    save();
  });
  $('replayEnabled').checked = config.replayEnabled;
  $('replayEnabled').addEventListener('change', (e) => setReplay(e.target.checked));

  // Geräte an- oder abgesteckt → Listen aktualisieren, Engine neu starten
  navigator.mediaDevices.addEventListener('devicechange', async () => {
    const f = await refreshDevices();
    applyDeviceState(f);
    restartEngine();
  });

  save();
  await applyHotkeys();
  await restartEngine();
  // Sounds im Hintergrund vorladen, damit der erste Klick sofort spielt
  // nacheinander statt alle gleichzeitig (vermeidet Speicherspitzen beim Start),
  // Sounds mit Hotkey zuerst, und nur so viele, wie in den Sound-Speicher passen
  (async () => {
    const ordered = [...config.pads].sort((a, b) => (b.hotkey ? 1 : 0) - (a.hotkey ? 1 : 0));
    for (const pad of ordered) {
      if (buffers.full()) break;
      await loadBuffer(pad);
    }
  })();
  animateMeters();
  if (config.replayEnabled) setReplay(true);

  // Teilen & Updates
  $('packBtn').addEventListener('click', openPackDialog);
  $('packCancel').addEventListener('click', () => { $('packDialog').hidden = true; });
  $('packExport').addEventListener('click', exportPack);
  $('packImport').addEventListener('click', async () => {
    const p = await window.api.pickPack();
    if (p) importPack(p);
  });
  $('packAll').addEventListener('change', (e) => {
    $('packList').querySelectorAll('input').forEach((b) => { b.checked = e.target.checked; });
  });
  window.api.onPackOpen((p) => importPack(p));
  for (const p of await window.api.pendingPacks()) await importPack(p);

  $('appVersion').textContent = 'Version ' + await window.api.appVersion();
  $('updateBtn').addEventListener('click', checkForUpdates);
}

init();
