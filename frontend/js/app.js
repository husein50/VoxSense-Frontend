"use strict";

function resolveApiBase() {
  // Only accept Cloudflare quick-tunnel / localhost URLs from ?api= so a crafted link
  // cannot send your recordings to an unknown server.
  const allowed = /^https:\/\/[a-z0-9-]+\.trycloudflare\.com$|^https?:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/i;
  try {
    const fromQuery = new URLSearchParams(location.search).get("api");
    if (fromQuery && allowed.test(fromQuery.replace(/\/$/, ""))) {
      localStorage.setItem("voxsense_api", fromQuery.replace(/\/$/, ""));
    }
  } catch {}
  let saved = "";
  try { saved = localStorage.getItem("voxsense_api") || ""; } catch {}
  return (saved || window.VOXSENSE_API_URL || "http://127.0.0.1:8000").replace(/\/$/, "");
}
const API_BASE = resolveApiBase();
const MAX_FILE_BYTES = 30 * 1024 * 1024;
const ACCEPTED_EXTENSIONS = [".wav", ".mp3", ".flac", ".ogg", ".m4a"];
const EMOTION_DESCRIPTIONS = {
  Neutral: "A relatively even vocal expression.",
  Calm: "A gentle, relaxed vocal expression.",
  Happy: "An upbeat expression with positive energy.",
  Sad: "A subdued expression that may carry a low mood.",
  Angry: "An intense expression that may convey frustration.",
  Fearful: "An apprehensive expression that may signal worry.",
  Disgust: "An aversive expression associated with strong dislike.",
  Surprised: "A sudden expressive response to something unexpected."
};

const $ = (id) => document.getElementById(id);
const input = $("audioInput");
const dropzone = $("dropzone");
const analyzeButton = $("analyzeButton");
let selectedFile = null;
let previewUrl = null;
let isAnalyzing = false;

function buildWaveform(target, count) {
  target.innerHTML = "";
  for (let i = 0; i < count; i++) {
    const bar = document.createElement("span");
    const height = 10 + Math.abs(Math.sin(i * 0.61) * Math.cos(i * 0.17)) * 75;
    bar.style.height = `${height}px`;
    bar.style.animationDelay = `${(i % 11) * 0.07}s`;
    target.appendChild(bar);
  }
}

function showError(message) {
  $("uploadError").textContent = message;
  $("uploadError").classList.remove("hidden");
}
function clearError() {
  $("uploadError").textContent = "";
  $("uploadError").classList.add("hidden");
}
function formatBytes(bytes) {
  return bytes < 1024 * 1024 ? `${(bytes / 1024).toFixed(0)} KB` : `${(bytes / 1024 / 1024).toFixed(2)} MB`;
}
function isSupported(file) {
  const name = file.name.toLowerCase();
  return ACCEPTED_EXTENSIONS.some((extension) => name.endsWith(extension));
}
function selectFile(file, label) {
  clearError();
  if (!file) return;
  if (!isSupported(file)) {
    showError(`Unsupported format. Please choose ${ACCEPTED_EXTENSIONS.join(", ")}.`);
    return;
  }
  if (file.size === 0) {
    showError("This file is empty. Choose a recording with audio.");
    return;
  }
  if (file.size > MAX_FILE_BYTES) {
    showError("This recording is larger than the 30 MB upload limit.");
    return;
  }
  selectedFile = file;
  $("fileName").textContent = file.name;
  $("fileDetails").textContent = `${formatBytes(file.size)} · ${label || "Audio file"}`;
  $("fileCard").classList.remove("hidden");
  $("dropzone").classList.add("hidden");
  $("recordBody").classList.add("hidden");
  $("audioPreview").classList.remove("hidden");
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = URL.createObjectURL(file);
  $("audioPreview").src = previewUrl;
  analyzeButton.disabled = false;
  resetResults();
}
function removeFile() {
  selectedFile = null;
  input.value = "";
  $("fileCard").classList.add("hidden");
  $("dropzone").classList.remove("hidden");
  showTab(activeTab);
  $("audioPreview").pause();
  $("audioPreview").removeAttribute("src");
  $("audioPreview").classList.add("hidden");
  if (previewUrl) URL.revokeObjectURL(previewUrl);
  previewUrl = null;
  analyzeButton.disabled = true;
  clearError();
  resetResults();
}
function resetResults() {
  $("emptyState").classList.remove("hidden");
  $("loadingState").classList.add("hidden");
  $("results").classList.add("hidden");
  $("resultState").textContent = "AWAITING AUDIO";
}
function setApiStatus(online, message) {
  $("apiLight").classList.toggle("online", online);
  $("apiStatus").textContent = message;
}
async function checkApi() {
  try {
    const response = await fetch(`${API_BASE}/health`, { method: "GET" });
    if (!response.ok) throw new Error("API unavailable");
    setApiStatus(true, "VoxSense API connected");
  } catch {
    setApiStatus(false, "API not reachable — start the backend and the Cloudflare tunnel");
  }
}
function setLoadingStage(stage, message) {
  $("loadingMessage").textContent = message;
  const labels = document.querySelectorAll(".loading-steps span");
  labels.forEach((label, index) => label.classList.toggle("active", index <= stage));
}
function showLoading() {
  $("emptyState").classList.add("hidden");
  $("results").classList.add("hidden");
  $("loadingState").classList.remove("hidden");
  $("resultState").textContent = "ANALYZING";
  setLoadingStage(0, "Preparing audio features");
  // These are descriptive UI stages, not claims about backend progress.
  window.setTimeout(() => {
    if (isAnalyzing) setLoadingStage(1, "Running the trained ensemble");
  }, 900);
  window.setTimeout(() => {
    if (isAnalyzing) setLoadingStage(2, "Preparing the model response");
  }, 1800);
}
function renderResults(data) {
  if (!data || typeof data.emotion !== "string" || typeof data.score !== "number" || !data.scores || typeof data.scores !== "object") {
    throw new Error("The API returned an unexpected response. Check the backend response format.");
  }
  const entries = Object.entries(data.scores).filter(([, value]) => Number.isFinite(Number(value)));
  if (entries.length !== 8) throw new Error("The API response must contain scores for all eight emotion classes.");

  $("dominantEmotion").textContent = data.emotion;
  $("dominantDescription").textContent = EMOTION_DESCRIPTIONS[data.emotion] || "Detected from the vocal signal.";
  $("dominantScore").textContent = `${(data.score * 100).toFixed(1)}%`;
  $("scoreRing").style.setProperty("--score", `${Math.max(0, Math.min(1, data.score)) * 100}%`);
  const scoreList = $("scoreList");
  scoreList.innerHTML = "";
  entries.sort((a, b) => Number(b[1]) - Number(a[1]));
  entries.forEach(([emotion, rawScore]) => {
    const score = Math.max(0, Math.min(1, Number(rawScore)));
    const row = document.createElement("div");
    row.className = "score-row";
    const name = document.createElement("span");
    name.className = "score-name";
    name.textContent = emotion;
    const track = document.createElement("div");
    track.className = "score-track";
    const fill = document.createElement("div");
    fill.className = "score-fill";
    fill.style.width = `${score * 100}%`;
    track.appendChild(fill);
    const value = document.createElement("span");
    value.className = "score-value";
    value.textContent = `${(score * 100).toFixed(1)}%`;
    row.append(name, track, value);
    scoreList.appendChild(row);
  });
  $("scoreNote").textContent = data.score_note || "Softmax scores are model scores, not calibrated probabilities of correctness.";
  $("loadingState").classList.add("hidden");
  $("results").classList.remove("hidden");
  $("resultState").textContent = "ANALYSIS COMPLETE";
}
async function analyze() {
  if (!selectedFile || isAnalyzing) return;
  isAnalyzing = true;
  analyzeButton.disabled = true;
  $("analyzeButton").innerHTML = "Analyzing <span>···</span>";
  clearError();
  showLoading();
  try {
    const body = new FormData();
    body.append("file", selectedFile, selectedFile.name);
    const response = await fetch(`${API_BASE}/predict`, { method: "POST", body });
    let payload;
    try { payload = await response.json(); } catch { throw new Error("The backend returned an unreadable response."); }
    if (!response.ok) throw new Error(payload.detail || `Analysis failed (HTTP ${response.status}).`);
    renderResults(payload);
  } catch (error) {
    $("loadingState").classList.add("hidden");
    $("emptyState").classList.remove("hidden");
    $("resultState").textContent = "ANALYSIS FAILED";
    showError(error.message || "Unable to analyze this recording. Please try again.");
  } finally {
    isAnalyzing = false;
    analyzeButton.disabled = !selectedFile;
    $("analyzeButton").innerHTML = "Analyze emotion <span>↗</span>";
  }
}

$("browseButton").addEventListener("click", (event) => { event.stopPropagation(); input.click(); });
dropzone.addEventListener("click", () => input.click());
dropzone.addEventListener("keydown", (event) => {
  if (event.key === "Enter" || event.key === " ") { event.preventDefault(); input.click(); }
});
input.addEventListener("change", () => selectFile(input.files[0], "Uploaded file"));
["dragenter", "dragover"].forEach((eventName) => dropzone.addEventListener(eventName, (event) => {
  event.preventDefault(); dropzone.classList.add("dragover");
}));
["dragleave", "drop"].forEach((eventName) => dropzone.addEventListener(eventName, (event) => {
  event.preventDefault(); dropzone.classList.remove("dragover");
}));
dropzone.addEventListener("drop", (event) => selectFile(event.dataTransfer.files[0], "Uploaded file"));
$("removeFile").addEventListener("click", removeFile);
analyzeButton.addEventListener("click", analyze);
$("analyzeAgain").addEventListener("click", removeFile);
/* ---------- Tabs ---------- */
let activeTab = "record";
function showTab(name) {
  activeTab = name;
  $("tabRecord").classList.toggle("active", name === "record");
  $("tabUpload").classList.toggle("active", name === "upload");
  $("tabRecord").setAttribute("aria-selected", String(name === "record"));
  $("tabUpload").setAttribute("aria-selected", String(name === "upload"));
  const hasFile = !!selectedFile;
  $("recordBody").classList.toggle("hidden", hasFile || name !== "record");
  $("uploadBody").classList.toggle("hidden", hasFile || name !== "upload");
  $("dropzone").classList.toggle("hidden", hasFile);
}
$("tabRecord").addEventListener("click", () => { if (!recorder) { if (selectedFile) removeFile(); showTab("record"); } });
$("tabUpload").addEventListener("click", () => { if (!recorder) { if (selectedFile) removeFile(); showTab("upload"); } });

/* ---------- Microphone recording (converted to 22.05 kHz mono WAV in the browser) ---------- */
const MAX_RECORD_SECONDS = 8;
const TARGET_RATE = 22050;
const recWave = $("recWave");
for (let i = 0; i < 28; i++) recWave.appendChild(document.createElement("span"));
let recorder = null, recStream = null, recChunks = [], recTimerId = null, recStart = 0;
let audioCtx = null, analyser = null, rafId = null;

function fmtTime(seconds) {
  const s = Math.floor(seconds);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
}
function animateLevel() {
  if (!analyser) return;
  const data = new Uint8Array(analyser.frequencyBinCount);
  analyser.getByteFrequencyData(data);
  const bars = recWave.children;
  for (let i = 0; i < bars.length; i++) {
    const v = data[Math.floor((i / bars.length) * data.length * 0.6)] / 255;
    bars[i].style.height = `${6 + v * 32}px`;
  }
  rafId = requestAnimationFrame(animateLevel);
}
function stopMeter() {
  if (rafId) cancelAnimationFrame(rafId);
  rafId = null;
  if (audioCtx) { audioCtx.close().catch(() => {}); audioCtx = null; }
  analyser = null;
  Array.from(recWave.children).forEach((b) => (b.style.height = "6px"));
}
async function startRecording() {
  clearError();
  if (!navigator.mediaDevices || !window.MediaRecorder) {
    showError("Recording is not supported in this browser. Use Chrome, Edge, Firefox or Safari, or upload a file instead.");
    return;
  }
  try {
    // Raw signal: the model was trained on clean studio speech, so we avoid browser "enhancements".
    recStream = await navigator.mediaDevices.getUserMedia({
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false }
    });
  } catch {
    showError("Microphone access was denied. Allow the microphone in the browser address bar and try again.");
    return;
  }
  recChunks = [];
  recorder = new MediaRecorder(recStream);
  recorder.ondataavailable = (e) => { if (e.data.size) recChunks.push(e.data); };
  recorder.onstop = onRecordingStopped;
  recorder.start();

  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const source = audioCtx.createMediaStreamSource(recStream);
  analyser = audioCtx.createAnalyser();
  analyser.fftSize = 256;
  source.connect(analyser);
  animateLevel();

  recStart = Date.now();
  $("recButton").classList.add("recording");
  $("recButton").setAttribute("aria-label", "Stop recording");
  $("recHint").textContent = "Recording… tap again to stop.";
  $("recTimer").textContent = "00:00";
  recTimerId = setInterval(() => {
    const elapsed = (Date.now() - recStart) / 1000;
    $("recTimer").textContent = fmtTime(elapsed);
    if (elapsed >= MAX_RECORD_SECONDS) stopRecording();
  }, 200);
}
function stopRecording() {
  if (recorder && recorder.state !== "inactive") recorder.stop();
}
async function onRecordingStopped() {
  clearInterval(recTimerId);
  stopMeter();
  if (recStream) recStream.getTracks().forEach((t) => t.stop());
  $("recButton").classList.remove("recording");
  $("recButton").setAttribute("aria-label", "Start recording");
  $("recHint").textContent = "Tap to record. Speak one sentence (about 3 seconds).";
  const mime = recorder.mimeType || "audio/webm";
  recorder = null;
  try {
    const blob = new Blob(recChunks, { type: mime });
    const wav = await blobToWav(blob);
    const file = new File([wav], "recording.wav", { type: "audio/wav" });
    selectFile(file, "Microphone recording");
  } catch (err) {
    showError("Could not process the recording. Please try again or upload a file.");
  }
}
$("recButton").addEventListener("click", () => (recorder ? stopRecording() : startRecording()));

async function blobToWav(blob) {
  const buffer = await blob.arrayBuffer();
  const ctx = new (window.AudioContext || window.webkitAudioContext)();
  const decoded = await ctx.decodeAudioData(buffer);
  ctx.close().catch(() => {});
  // Resample to 22,050 Hz mono (same rate the backend/model expects).
  const length = Math.ceil(decoded.duration * TARGET_RATE);
  const offline = new OfflineAudioContext(1, length, TARGET_RATE);
  const src = offline.createBufferSource();
  src.buffer = decoded;
  src.connect(offline.destination);
  src.start();
  const rendered = await offline.startRendering();
  return encodeWav(rendered.getChannelData(0), TARGET_RATE);
}
function encodeWav(samples, sampleRate) {
  const out = new DataView(new ArrayBuffer(44 + samples.length * 2));
  const writeStr = (o, s) => { for (let i = 0; i < s.length; i++) out.setUint8(o + i, s.charCodeAt(i)); };
  writeStr(0, "RIFF"); out.setUint32(4, 36 + samples.length * 2, true);
  writeStr(8, "WAVE"); writeStr(12, "fmt "); out.setUint32(16, 16, true);
  out.setUint16(20, 1, true); out.setUint16(22, 1, true);
  out.setUint32(24, sampleRate, true); out.setUint32(28, sampleRate * 2, true);
  out.setUint16(32, 2, true); out.setUint16(34, 16, true);
  writeStr(36, "data"); out.setUint32(40, samples.length * 2, true);
  for (let i = 0; i < samples.length; i++) {
    const s = Math.max(-1, Math.min(1, samples[i]));
    out.setInt16(44 + i * 2, s < 0 ? s * 0x8000 : s * 0x7fff, true);
  }
  return out.buffer;
}


checkApi();
window.setInterval(checkApi, 30000);
