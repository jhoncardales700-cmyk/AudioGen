const $ = (selector) => document.querySelector(selector);

const textInput = $('#textInput');
const charCount = $('#charCount');
const languageSelect = $('#languageSelect');
const voiceSelect = $('#voiceSelect');
const speedSlider = $('#speedSlider');
const pitchSlider = $('#pitchSlider');
const speedValue = $('#speedValue');
const pitchValue = $('#pitchValue');
const generateBtn = $('#generateBtn');
const toast = $('#toast');
const resultPanel = $('#resultPanel');
const historyList = $('#historyList');
const historyCount = $('#historyCount');
const clearHistoryBtn = $('#clearHistoryBtn');
const audioElement = $('#audioElement');
const playPauseBtn = $('#playPauseBtn');
const seekSlider = $('#seekSlider');
const currentTimeLabel = $('#currentTime');
const durationLabel = $('#duration');
const setupNotice = $('#setupNotice');
const serviceStatus = $('#serviceStatus');
const statusLabel = $('#statusLabel');

const DB_NAME = 'audiogen-library';
const DB_VERSION = 1;
const STORE_NAME = 'audios';
const MAX_TEXT_BYTES = 4500;

const VOICE_OPTIONS = {
  es: [
    { id: 'es-female', label: 'Lucía · Femenina', gender: 'Femenina' },
    { id: 'es-male', label: 'Mateo · Masculina', gender: 'Masculina' }
  ],
  en: [
    { id: 'en-female', label: 'Emma · Femenina', gender: 'Femenina' },
    { id: 'en-male', label: 'Oliver · Masculina', gender: 'Masculina' }
  ]
};

let dbPromise;
let currentRecord = null;
let currentObjectUrl = null;
let toastTimeout = null;
let historyRecords = [];
let serviceConfigured = false;

function openDatabase() {
  if (!('indexedDB' in window)) return Promise.reject(new Error('Este navegador no permite guardar el historial local.'));
  if (dbPromise) return dbPromise;
  dbPromise = new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, DB_VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('No se pudo abrir la biblioteca local.'));
    request.onblocked = () => reject(new Error('La biblioteca está bloqueada por otra pestaña. Cierra las demás pestañas de AudioGen e inténtalo de nuevo.'));
  });
  return dbPromise;
}

async function storeOperation(mode, operation) {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, mode);
    const store = tx.objectStore(STORE_NAME);
    let result;
    try { result = operation(store); }
    catch (error) { reject(error); return; }
    tx.oncomplete = () => resolve(result?.result ?? result);
    tx.onerror = () => reject(tx.error || new Error('No se pudo actualizar la biblioteca.'));
    tx.onabort = () => reject(tx.error || new Error('La operación de biblioteca fue cancelada.'));
  });
}

async function saveRecord(record) {
  await storeOperation('readwrite', (store) => store.put(record));
  const records = await getAllRecords();
  if (records.length > 40) {
    const oldRecords = records.slice(40);
    await storeOperation('readwrite', (store) => oldRecords.forEach((item) => store.delete(item.id)));
  }
}

async function getAllRecords() {
  const db = await openDatabase();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE_NAME, 'readonly').objectStore(STORE_NAME).getAll();
    request.onsuccess = () => resolve(request.result.sort((a, b) => b.createdAt - a.createdAt));
    request.onerror = () => reject(request.error || new Error('No se pudo leer el historial.'));
  });
}

async function deleteRecord(id) {
  await storeOperation('readwrite', (store) => store.delete(id));
}

async function deleteAllRecords() {
  await storeOperation('readwrite', (store) => store.clear());
}

function updateTextCount() {
  const bytes = new TextEncoder().encode(textInput.value).length;
  charCount.textContent = `${bytes.toLocaleString('es-CO')} / ${MAX_TEXT_BYTES.toLocaleString('es-CO')} bytes`;
  charCount.classList.toggle('over-limit', bytes > MAX_TEXT_BYTES);
}

function updateVoiceOptions() {
  const language = languageSelect.value;
  const choices = VOICE_OPTIONS[language] || VOICE_OPTIONS.es;
  voiceSelect.replaceChildren();
  for (const voice of choices) {
    const option = document.createElement('option');
    option.value = voice.id;
    option.textContent = voice.label;
    voiceSelect.append(option);
  }
}

function updateSliderLabels() {
  speedValue.textContent = `${Number(speedSlider.value).toFixed(2)}×`;
  const pitch = Number(pitchSlider.value);
  pitchValue.textContent = `${pitch > 0 ? '+' : ''}${pitch} st`;
}

function showToast(message, success = false) {
  window.clearTimeout(toastTimeout);
  toast.textContent = message;
  toast.classList.toggle('success', success);
  toast.hidden = false;
  toastTimeout = window.setTimeout(() => { toast.hidden = true; }, 7000);
}

function setLoading(isLoading) {
  generateBtn.disabled = isLoading;
  generateBtn.classList.toggle('loading', isLoading);
  generateBtn.setAttribute('aria-busy', String(isLoading));
}

function formatTime(seconds) {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const mins = Math.floor(seconds / 60);
  const secs = Math.floor(seconds % 60).toString().padStart(2, '0');
  return `${mins}:${secs}`;
}

function makeTitle(text) {
  const firstLine = text.split(/\r?\n/).map((line) => line.trim()).find(Boolean) || 'Audio sin título';
  return firstLine.length > 54 ? `${firstLine.slice(0, 51).trimEnd()}…` : firstLine;
}

function safeFileName(title) {
  const cleaned = title.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 42);
  return `${cleaned || 'audiogen-audio'}.mp3`;
}

function getVoiceMetadata(voiceId) {
  const all = Object.values(VOICE_OPTIONS).flat();
  return all.find((voice) => voice.id === voiceId) || { label: 'Voz', gender: 'Voz' };
}

function makeObjectUrl(blob) {
  return URL.createObjectURL(blob);
}

function setCurrentRecord(record, autoPlay = false) {
  currentRecord = record;
  if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
  currentObjectUrl = makeObjectUrl(record.blob);
  audioElement.pause();
  audioElement.src = currentObjectUrl;
  audioElement.load();
  const voice = getVoiceMetadata(record.voiceId);
  const languageLabel = record.language === 'en' ? 'Inglés' : 'Español';
  $('#playerTitle').textContent = record.title;
  $('#playerVoice').textContent = `${voice.gender} · ${languageLabel}`;
  resultPanel.hidden = false;
  seekSlider.value = '0';
  currentTimeLabel.textContent = '0:00';
  durationLabel.textContent = '0:00';
  playPauseBtn.classList.remove('is-playing');
  playPauseBtn.setAttribute('aria-label', 'Reproducir audio');
  if (autoPlay) {
    audioElement.play().catch(() => showToast('El navegador bloqueó la reproducción automática. Pulsa reproducir para escuchar el audio.'));
  }
}

function downloadBlob(blob, title) {
  const url = makeObjectUrl(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = safeFileName(title);
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1500);
}

function svgIcon(name) {
  const icons = {
    audio: '<svg viewBox="0 0 20 20" fill="none" aria-hidden="true"><path d="M3 8v4m4-8v12m4-15v18m4-12v6m4-9v12" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>',
    download: '<svg viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M9 2.5v8.2m-3-3 3 3 3-3M3 12v2.5h12V12" stroke="currentColor" stroke-width="1.35" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    trash: '<svg viewBox="0 0 18 18" fill="none" aria-hidden="true"><path d="M3.8 5.3h10.4M7 5.3V3.5h4v1.8m-6.1 0 .6 9.2h6.9l.6-9.2" stroke="currentColor" stroke-width="1.25" stroke-linecap="round" stroke-linejoin="round"/></svg>'
  };
  return icons[name] || icons.audio;
}

function renderHistory() {
  historyList.replaceChildren();
  historyCount.textContent = String(historyRecords.length);
  clearHistoryBtn.disabled = historyRecords.length === 0;
  if (!historyRecords.length) {
    const empty = document.createElement('div');
    empty.className = 'empty-history';
    empty.innerHTML = '<span class="empty-history-icon"><svg viewBox="0 0 30 30" fill="none"><path d="M8 5.5h9l5 5v13H8v-18Z" stroke="currentColor" stroke-width="1.35" stroke-linejoin="round"/><path d="M17 5.5v5h5M11.5 15h7M11.5 18.5h5" stroke="currentColor" stroke-width="1.3" stroke-linecap="round"/></svg></span><strong>Aún no hay audios</strong><span>Cuando generes tu primer audio, aparecerá aquí.</span>';
    historyList.append(empty);
    return;
  }

  for (const record of historyRecords) {
    const item = document.createElement('article');
    item.className = 'history-item';
    const icon = document.createElement('span');
    icon.className = 'history-item-icon';
    icon.innerHTML = svgIcon('audio');

    const main = document.createElement('div');
    main.className = 'history-item-main';
    const title = document.createElement('button');
    title.type = 'button';
    title.className = 'history-item-title';
    title.textContent = record.title;
    title.title = 'Cargar y reproducir este audio';
    title.addEventListener('click', () => setCurrentRecord(record, true));
    const metadata = document.createElement('span');
    metadata.className = 'history-item-meta';
    const voice = getVoiceMetadata(record.voiceId);
    const date = new Intl.DateTimeFormat('es-CO', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' }).format(new Date(record.createdAt));
    metadata.textContent = `${record.language === 'en' ? 'Inglés' : 'Español'} · ${voice.gender} · ${date}`;
    main.append(title, metadata);

    const actions = document.createElement('div');
    actions.className = 'history-item-actions';
    const download = document.createElement('button');
    download.type = 'button';
    download.className = 'icon-action';
    download.setAttribute('aria-label', `Descargar ${record.title}`);
    download.title = 'Descargar MP3';
    download.innerHTML = svgIcon('download');
    download.addEventListener('click', () => downloadBlob(record.blob, record.title));
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'icon-action delete';
    remove.setAttribute('aria-label', `Eliminar ${record.title}`);
    remove.title = 'Eliminar del historial';
    remove.innerHTML = svgIcon('trash');
    remove.addEventListener('click', async () => {
      try {
        await deleteRecord(record.id);
        historyRecords = historyRecords.filter((entry) => entry.id !== record.id);
        if (currentRecord?.id === record.id) clearCurrentAudio();
        renderHistory();
      } catch (error) {
        showToast(error.message || 'No se pudo eliminar el audio.');
      }
    });
    actions.append(download, remove);
    item.append(icon, main, actions);
    historyList.append(item);
  }
}

function clearCurrentAudio() {
  audioElement.pause();
  audioElement.removeAttribute('src');
  audioElement.load();
  if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
  currentObjectUrl = null;
  currentRecord = null;
  resultPanel.hidden = true;
}

async function refreshHistory() {
  try {
    historyRecords = await getAllRecords();
    renderHistory();
  } catch (error) {
    showToast(error.message || 'No se pudo abrir el historial local.');
    historyRecords = [];
    renderHistory();
  }
}

async function checkServiceStatus() {
  try {
    const response = await fetch('/api/status', { cache: 'no-store' });
    if (!response.ok) throw new Error('El servidor no respondió.');
    const status = await response.json();
    serviceConfigured = Boolean(status.configured);
    serviceStatus.classList.toggle('ready', serviceConfigured);
    serviceStatus.classList.toggle('error', !serviceConfigured);
    statusLabel.textContent = serviceConfigured ? 'Motor gratuito listo' : 'Motor no instalado';
    setupNotice.hidden = serviceConfigured;
  } catch {
    serviceConfigured = false;
    serviceStatus.classList.add('error');
    statusLabel.textContent = 'Servidor no disponible';
    setupNotice.hidden = false;
  }
}

async function generateAudio() {
  const text = textInput.value.trim();
  const textBytes = new TextEncoder().encode(text).length;
  if (!text) {
    showToast('Escribe o pega un texto antes de generar el audio.');
    textInput.focus();
    return;
  }
  if (textBytes > MAX_TEXT_BYTES) {
    showToast(`Tu texto ocupa ${textBytes.toLocaleString('es-CO')} bytes. El máximo permitido es ${MAX_TEXT_BYTES.toLocaleString('es-CO')} bytes.`);
    return;
  }

  setLoading(true);
  toast.hidden = true;
  try {
    const response = await fetch('/api/generate', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        text,
        language: languageSelect.value,
        voiceId: voiceSelect.value,
        speed: Number(speedSlider.value),
        pitch: Number(pitchSlider.value)
      })
    });

    if (!response.ok) {
      const errorPayload = await response.json().catch(() => ({}));
      throw new Error(errorPayload.error || `No se pudo generar el audio (error ${response.status}).`);
    }

    const blob = await response.blob();
    if (!blob.size || (blob.type && !blob.type.includes('audio'))) {
      throw new Error('El servicio no devolvió un archivo de audio válido.');
    }

    const record = {
      id: crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(16).slice(2)}`,
      title: makeTitle(text),
      text,
      voiceId: voiceSelect.value,
      language: languageSelect.value,
      speed: Number(speedSlider.value),
      pitch: Number(pitchSlider.value),
      createdAt: Date.now(),
      blob
    };

    setCurrentRecord(record, false);
    try {
      await saveRecord(record);
      historyRecords = await getAllRecords();
      renderHistory();
      showToast('Audio generado y guardado en tu biblioteca.', true);
    } catch (storageError) {
      showToast(`El audio se generó correctamente, pero no se pudo guardar en el historial: ${storageError.message} Puedes escucharlo y descargarlo.`, false);
    }
  } catch (error) {
    showToast(error.message || 'Ocurrió un error al generar el audio.');
  } finally {
    setLoading(false);
  }
}

$('#clearTextBtn').addEventListener('click', () => {
  textInput.value = '';
  updateTextCount();
  textInput.focus();
});
textInput.addEventListener('input', updateTextCount);
languageSelect.addEventListener('change', updateVoiceOptions);
speedSlider.addEventListener('input', updateSliderLabels);
pitchSlider.addEventListener('input', updateSliderLabels);
generateBtn.addEventListener('click', generateAudio);

playPauseBtn.addEventListener('click', () => {
  if (!currentRecord) return;
  if (audioElement.paused) {
    audioElement.play().catch(() => showToast('No se pudo reproducir el audio en este navegador.'));
  } else {
    audioElement.pause();
  }
});

$('#stopBtn').addEventListener('click', () => {
  audioElement.pause();
  audioElement.currentTime = 0;
  seekSlider.value = '0';
  currentTimeLabel.textContent = '0:00';
});

audioElement.addEventListener('play', () => {
  playPauseBtn.classList.add('is-playing');
  playPauseBtn.setAttribute('aria-label', 'Pausar audio');
});
audioElement.addEventListener('pause', () => {
  playPauseBtn.classList.remove('is-playing');
  playPauseBtn.setAttribute('aria-label', 'Reproducir audio');
});
audioElement.addEventListener('timeupdate', () => {
  if (Number.isFinite(audioElement.duration) && audioElement.duration > 0) {
    seekSlider.value = String((audioElement.currentTime / audioElement.duration) * 100);
  }
  currentTimeLabel.textContent = formatTime(audioElement.currentTime);
});
audioElement.addEventListener('loadedmetadata', () => {
  durationLabel.textContent = formatTime(audioElement.duration);
});
audioElement.addEventListener('ended', () => {
  seekSlider.value = '0';
  currentTimeLabel.textContent = '0:00';
});
audioElement.addEventListener('error', () => {
  if (currentRecord) showToast('No se pudo leer el archivo de audio. Vuelve a generarlo o descarga una copia desde tu historial.');
});
seekSlider.addEventListener('input', () => {
  if (Number.isFinite(audioElement.duration) && audioElement.duration > 0) {
    audioElement.currentTime = (Number(seekSlider.value) / 100) * audioElement.duration;
  }
});

$('#downloadBtn').addEventListener('click', () => {
  if (currentRecord) downloadBlob(currentRecord.blob, currentRecord.title);
});

clearHistoryBtn.addEventListener('click', async () => {
  if (!historyRecords.length) return;
  const confirmed = window.confirm('¿Seguro que quieres borrar todos los audios guardados en este dispositivo?');
  if (!confirmed) return;
  try {
    await deleteAllRecords();
    historyRecords = [];
    clearCurrentAudio();
    renderHistory();
    showToast('Historial borrado de este dispositivo.', true);
  } catch (error) {
    showToast(error.message || 'No se pudo borrar el historial.');
  }
});

window.addEventListener('beforeunload', () => {
  if (currentObjectUrl) URL.revokeObjectURL(currentObjectUrl);
});

updateVoiceOptions();
updateSliderLabels();
updateTextCount();
checkServiceStatus();
refreshHistory();
