(function () {
  "use strict";

  const LEVEL_COLORS = [
    "#64748b", "#3b82f6", "#06b6d4", "#10b981",
    "#f59e0b", "#f97316", "#ec4899", "#a855f7"
  ];

  const fileInput = document.getElementById("fileInput");
  const recBtn = document.getElementById("recBtn");
  const playBtn = document.getElementById("playBtn");
  const stopBtn = document.getElementById("stopBtn");
  const statusEl = document.getElementById("status");
  const canvas = document.getElementById("waveform");
  const ctx = canvas.getContext("2d");
  const gridEl = document.getElementById("sampleTableBody");
  const sampleWave = document.getElementById("sampleWave");
  const swCtx = sampleWave.getContext("2d");
  const legendEl = document.getElementById("legend");
  const streamBox = document.getElementById("streamBox");
  const streamLabel = document.getElementById("streamLabel");

  const metaDur = document.getElementById("metaDur");
  const metaRate = document.getElementById("metaRate");
  const metaCh = document.getElementById("metaCh");
  const metaBits = document.getElementById("metaBits");

  const audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  let audioBuffer = null;
  let sourceNode = null;
  let mediaRecorder = null;
  let mediaStream = null;
  let recordedChunks = [];
  let isRecording = false;
  let currentFile = null;
  let analyserNode = null;
  let micSourceNode = null;
  let rafId = null;
  let animTime = 0;
  let playbackPos = 0;
  let startedAt = 0;
  let manualStop = false;
  let recordings = [];
  let libAudio = null;

  try {
    recordings = JSON.parse(localStorage.getItem("adcRecordings") || "[]");
  } catch (e) { recordings = []; }

  const navPlayer = document.getElementById("navPlayer");
  const navLibrary = document.getElementById("navLibrary");
  const pagePlayer = document.getElementById("pagePlayer");
  const pageLibrary = document.getElementById("pageLibrary");
  const recList = document.getElementById("recList");

  const pageCover = document.getElementById("pageCover");
  const navBar = document.getElementById("navBar");
  const proceedBtn = document.getElementById("proceedBtn");
  const backBtn = document.getElementById("backBtn");

  proceedBtn.addEventListener("click", function () {
    pageCover.classList.remove("active");
    navBar.style.display = "flex";
    switchPage(true);
    statusEl.textContent = "Welcome! Import an audio file or record a clip to begin.";
  });

  backBtn.addEventListener("click", function () {
    stopPlayback();
    pagePlayer.classList.remove("active");
    navBar.style.display = "none";
    pageCover.classList.add("active");
  });

  function saveRecordings() {
    try { localStorage.setItem("adcRecordings", JSON.stringify(recordings)); }
    catch (e) { statusEl.textContent = "Storage full - could not save recordings."; }
  }

  function switchPage(showPlayer) {
    pagePlayer.classList.toggle("active", showPlayer);
    pageLibrary.classList.toggle("active", !showPlayer);
    navPlayer.classList.toggle("active", showPlayer);
    navLibrary.classList.toggle("active", !showPlayer);
    if (!showPlayer) renderLibrary();
  }

  function renderLibrary() {
    recList.innerHTML = "";
    if (recordings.length === 0) {
      recList.innerHTML = '<div class="empty-msg">No recordings yet. Go to the Player, press Record, and speak - your clips will appear here.</div>';
      return;
    }
    recordings.forEach(function (rec) {
      const card = document.createElement("div");
      card.className = "rec-card";
      card.innerHTML =
        '<div class="rec-icon">MIC</div>' +
        '<div class="rec-info">' +
          '<div class="rec-name">' + rec.name + "</div>" +
          '<div class="rec-date">' + rec.date + " - " + rec.duration + "s</div>" +
        "</div>" +
        '<div class="rec-actions">' +
          '<button class="mini-btn play" data-act="play" data-id="' + rec.id + '">Play</button>' +
          '<button class="mini-btn analyze" data-act="analyze" data-id="' + rec.id + '">Analyze</button>' +
          '<button class="mini-btn del" data-act="del" data-id="' + rec.id + '">Delete</button>' +
        "</div>";
      recList.appendChild(card);
    });
  }

  let libAudioBtn = null;
  let libPlaying = false;

  function resetLibButton() {
    if (libAudioBtn) {
      libAudioBtn.textContent = "Play";
      libAudioBtn.setAttribute("data-act", "play");
      libAudioBtn = null;
    }
    libPlaying = false;
  }

  function stopLibraryAudio() {
    if (libAudio) {
      try { libAudio.pause(); } catch (e) {}
      libAudio = null;
    }
    resetLibButton();
  }

  recList.addEventListener("click", async function (ev) {
    const btn = ev.target.closest("button");
    if (!btn) return;
    const id = btn.getAttribute("data-id");
    const act = btn.getAttribute("data-act");
    const rec = recordings.find(function (r) { return r.id === id; });
    if (!rec) return;

    if (act === "del") {
      if (!confirm("Delete this recording?")) return;
      recordings = recordings.filter(function (r) { return r.id !== id; });
      saveRecordings();
      renderLibrary();
      return;
    }

    if (act === "play") {
      if (libPlaying) return;
      stopLibraryAudio();
      libAudio = new Audio(rec.dataUrl);
      libAudioBtn = btn;
      libAudio.onended = resetLibButton;
      libAudio.onerror = function () {
        statusEl.textContent = "Could not play this recording.";
        stopLibraryAudio();
      };
      libPlaying = true;
      btn.textContent = "Stop";
      btn.setAttribute("data-act", "stop");
      libAudio.play().catch(function () {
        statusEl.textContent = "Playback failed - the browser blocked audio.";
        stopLibraryAudio();
      });
      return;
    }

    if (act === "stop") {
      stopLibraryAudio();
      statusEl.textContent = "Playback stopped.";
      return;
    }

    if (act === "analyze") {
      switchPage(true);
      try {
        const buf = await fetch(rec.dataUrl).then(function (r) { return r.arrayBuffer(); });
        await loadFromArrayBuffer(buf, rec.name);
      } catch (e) {
        statusEl.textContent = "Could not load recording.";
      }
    }
  });

  navPlayer.addEventListener("click", function () { switchPage(true); });
  navLibrary.addEventListener("click", function () { switchPage(false); });

  function buildLegend() {
    legendEl.innerHTML = "";
    for (let l = 0; l < 8; l++) {
      const chip = document.createElement("span");
      chip.className = "level-chip";
      chip.innerHTML = '<span class="level-dot" style="background:' + LEVEL_COLORS[l] + ';color:' + LEVEL_COLORS[l] + '"></span> Level ' + l;
      legendEl.appendChild(chip);
    }
  }
  buildLegend();

  // ---------- Core: decode audio into samples ----------
  async function loadFromArrayBuffer(arrayBuffer, filename) {
    statusEl.textContent = "Decoding audio...";
    audioBuffer = await audioCtx.decodeAudioData(arrayBuffer);
    currentFile = filename;
    playbackPos = 0;
    refreshAll();
  }

  function refreshAll() {
    drawWaveform();
    updateMeta();
    showSamples();
    playBtn.disabled = false;
    stopBtn.disabled = false;
  }

  function stopPlayback() {
    if (sourceNode) {
      if (audioBuffer) {
        playbackPos = Math.min(playbackPos + (audioCtx.currentTime - startedAt), audioBuffer.duration);
      }
      manualStop = true;
      try { sourceNode.stop(); } catch (e) {}
      sourceNode.disconnect();
      sourceNode = null;
    }
  }

  // ---------- Waveform ----------
  function drawWaveform() {
    const w = canvas.width, h = canvas.height;
    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#0b0820");
    grad.addColorStop(1, "#120c2e");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(167,139,250,.15)";
    ctx.lineWidth = 1;
    for (let g = 1; g < 4; g++) {
      const y = (h / 4) * g;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    if (!audioBuffer) {
      ctx.fillStyle = "#a5b4fc";
      ctx.font = "14px Segoe UI, Arial";
      ctx.textAlign = "center";
      ctx.fillText("No audio loaded - waveform will appear here", w / 2, h / 2);
      return;
    }

    const data = audioBuffer.getChannelData(0);
    const step = Math.ceil(data.length / w);

    const glow = ctx.createLinearGradient(0, 0, w, 0);
    glow.addColorStop(0, "#22d3ee");
    glow.addColorStop(0.5, "#a78bfa");
    glow.addColorStop(1, "#f472b6");
    ctx.strokeStyle = glow;
    ctx.lineWidth = 2.5;
    ctx.shadowColor = "#a78bfa";
    ctx.shadowBlur = 12;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const start = x * step;
      const end = Math.min(start + step, data.length);
      let min = 1, max = -1;
      for (let i = start; i < end; i++) {
        const v = data[i];
        if (v < min) min = v;
        if (v > max) max = v;
      }
      const yMin = ((min + 1) / 2) * (h - 4) + 2;
      const yMax = ((max + 1) / 2) * (h - 4) + 2;
      ctx.moveTo(x, yMin);
      ctx.lineTo(x, yMax);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;
  }

  // ---------- Live waveform while recording ----------
  function drawLiveWaveform() {
    const w = canvas.width, h = canvas.height;
    animTime += 0.04;

    ctx.clearRect(0, 0, w, h);
    const grad = ctx.createLinearGradient(0, 0, 0, h);
    grad.addColorStop(0, "#0b0820");
    grad.addColorStop(1, "#120c2e");
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);

    ctx.strokeStyle = "rgba(167,139,250,.15)";
    ctx.lineWidth = 1;
    for (let g = 1; g < 4; g++) {
      const y = (h / 4) * g;
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    // scrolling reference line
    const refY = h / 2 + Math.sin(animTime * 2) * 4;
    ctx.strokeStyle = "rgba(34,211,238,.35)";
    ctx.setLineDash([6, 8]);
    ctx.beginPath();
    ctx.moveTo(0, refY);
    ctx.lineTo(w, refY);
    ctx.stroke();
    ctx.setLineDash([]);

    const data = new Uint8Array(analyserNode.fftSize);
    analyserNode.getByteTimeDomainData(data);
    const n = data.length;

    const glow = ctx.createLinearGradient(0, 0, w, 0);
    glow.addColorStop(0, "#22d3ee");
    glow.addColorStop(0.5, "#a78bfa");
    glow.addColorStop(1, "#f472b6");
    ctx.strokeStyle = glow;
    ctx.lineWidth = 3;
    ctx.shadowColor = "#22d3ee";
    ctx.shadowBlur = 14;
    ctx.beginPath();
    for (let x = 0; x < w; x++) {
      const i = Math.floor(x / w * n);
      const v = (data[i] - 128) / 128;
      const y = (1 - v) * (h / 2 - 8) + 4;
      if (x === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.stroke();
    ctx.shadowBlur = 0;

    // sweeping playhead
    const px = ((animTime * 220) % (w + 80)) - 40;
    ctx.fillStyle = "rgba(244,114,182,.9)";
    ctx.shadowColor = "#f472b6";
    ctx.shadowBlur = 10;
    ctx.fillRect(px - 2, 0, 4, h);
    ctx.shadowBlur = 0;

    // live label
    ctx.fillStyle = "#f87171";
    ctx.font = "bold 14px Segoe UI, Arial";
    ctx.textAlign = "left";
    ctx.fillText("LIVE - RECORDING", 10, 20);

    rafId = requestAnimationFrame(drawLiveWaveform);
  }

  // ---------- Metadata ----------
  function updateMeta() {
    if (!audioBuffer) { metaDur.textContent = "-"; metaRate.textContent = "-"; metaCh.textContent = "-"; metaBits.textContent = "-"; return; }
    const dur = audioBuffer.duration;
    metaDur.textContent = dur.toFixed(2) + " s";
    metaRate.textContent = audioBuffer.sampleRate + " Hz";
    metaCh.textContent = audioBuffer.numberOfChannels;
    metaBits.textContent = "4";
  }

  // ---------- Digital samples + binary ----------
  function drawSampleWave(samples) {
    const w = sampleWave.width, h = sampleWave.height;
    const padT = 8, padB = 8;
    swCtx.clearRect(0, 0, w, h);
    swCtx.fillStyle = "rgba(8,6,26,0.8)";
    swCtx.fillRect(0, 0, w, h);

    for (let l = 0; l < 8; l++) {
      const y = h - padB - (l / 7) * (h - padT - padB);
      swCtx.strokeStyle = "rgba(148,163,184,0.15)";
      swCtx.lineWidth = 1;
      swCtx.beginPath();
      swCtx.moveTo(0, y);
      swCtx.lineTo(w, y);
      swCtx.stroke();
      swCtx.fillStyle = LEVEL_COLORS[l];
      swCtx.font = "10px Consolas, monospace";
      swCtx.textAlign = "left";
      swCtx.fillText("L" + l, 4, y - 2);
    }

    if (samples.length < 2) {
      swCtx.fillStyle = "#a5b4fc";
      swCtx.font = "13px Segoe UI, Arial";
      swCtx.textAlign = "center";
      swCtx.fillText("No audio loaded - sample wave will appear here", w / 2, h / 2);
      return;
    }

    // smooth sine-style line through the quantized sample values
    const yFor = function (v) { return h - padB - (v / 7) * (h - padT - padB); };
    swCtx.lineWidth = 2.5;
    swCtx.shadowBlur = 10;
    swCtx.beginPath();
    for (let n = 0; n < samples.length; n++) {
      const x = (n / (samples.length - 1)) * (w - 10) + 5;
      const y = yFor(samples[n].int);
      if (n === 0) swCtx.moveTo(x, y);
      else swCtx.lineTo(x, y);
    }
    const waveGrad = swCtx.createLinearGradient(0, 0, w, 0);
    waveGrad.addColorStop(0, "#22d3ee");
    waveGrad.addColorStop(0.5, "#a78bfa");
    waveGrad.addColorStop(1, "#f472b6");
    swCtx.strokeStyle = waveGrad;
    swCtx.shadowColor = "#a78bfa";
    swCtx.stroke();
    swCtx.shadowBlur = 0;

    // sample dots colored by level
    for (let n = 0; n < samples.length; n++) {
      const x = (n / (samples.length - 1)) * (w - 10) + 5;
      const y = yFor(samples[n].int);
      swCtx.beginPath();
      swCtx.arc(x, y, 3, 0, Math.PI * 2);
      swCtx.fillStyle = LEVEL_COLORS[samples[n].int];
      swCtx.shadowColor = LEVEL_COLORS[samples[n].int];
      swCtx.shadowBlur = 8;
      swCtx.fill();
    }
    swCtx.shadowBlur = 0;
  }

  function showSamples() {
    gridEl.innerHTML = "";
    streamBox.innerHTML = "";
    streamLabel.textContent = "";
    if (!audioBuffer) { drawSampleWave([]); return; }

    const data = audioBuffer.getChannelData(0);
    const count = Math.min(64, data.length);
    const step = Math.max(1, Math.floor(data.length / count));
    const samples = [];

    for (let i = 0; i < count; i++) {
      const idx = i * step;
      const floatVal = data[idx];
      const intVal = Math.round((floatVal + 1) / 2 * 7);
      const clamped = Math.max(0, Math.min(7, intVal));
      const bin = clamped.toString(2).padStart(4, "0");
      samples.push({ idx, float: floatVal, int: clamped, bin });
    }

    drawSampleWave(samples);

    samples.forEach((s, n) => {
      const tr = document.createElement("tr");
      tr.innerHTML =
        '<td class="t-num">' + n + "</td>" +
        '<td class="t-time">' + (s.idx / audioBuffer.sampleRate).toFixed(4) + "</td>" +
        '<td><span class="t-chip" style="background:' + LEVEL_COLORS[s.int] + ';color:' + LEVEL_COLORS[s.int] + '"></span></td>' +
        '<td class="t-val" style="color:' + LEVEL_COLORS[s.int] + '">' + s.int + "</td>" +
        '<td class="t-bin">' +
          s.bin.split("").map(d => '<span class="b' + d + '">' + d + "</span>").join("") +
        "</td>";
      gridEl.appendChild(tr);
    });

    // combined binary stream: all samples concatenated, chunked in bytes
    const combined = samples.map(s => s.bin).join("");
    let html = "";
    for (let i = 0; i < combined.length; i += 8) {
      const chunk = combined.slice(i, i + 8);
      html += '<span class="byte">' +
        chunk.split("").map(d => '<span class="b' + d + '">' + d + "</span>").join("") +
        "</span>";
    }
    streamBox.innerHTML = html;
    streamLabel.innerHTML =
      "Combined binary data: <b>" + samples.length + " samples x 3 bits = " + combined.length + " bits</b> (" +
      (combined.length / 8) + " bytes). Each 4-bit chunk is one ADC sample. Read the samples left to right.";

    statusEl.textContent = "Shown: " + samples.length + " samples (4-bit resolution, values 0-7) from \"" + currentFile + "\". Each sample is the voltage captured by the ADC, converted to a binary number.";
  }

  // ---------- Playback ----------
  function play() {
    if (!audioBuffer) return;
    if (sourceNode) {
      statusEl.textContent = "Already playing - press Stop first.";
      return;
    }
    stopPlayback();
    if (audioCtx.state === "suspended") audioCtx.resume();
    sourceNode = audioCtx.createBufferSource();
    sourceNode.buffer = audioBuffer;
    sourceNode.connect(audioCtx.destination);
    const offset = Math.min(playbackPos, Math.max(0, audioBuffer.duration - 0.001));
    startedAt = audioCtx.currentTime;
    manualStop = false;
    sourceNode.onended = function () {
      if (!manualStop) playbackPos = 0;
      sourceNode = null;
    };
    sourceNode.start(0, offset);
    statusEl.textContent = offset > 0 ? "Playing from " + offset.toFixed(2) + "s..." : "Playing...";
  }

  function stop() {
    stopPlayback();
    statusEl.textContent = "Paused at " + playbackPos.toFixed(2) + "s - press Play to continue from here.";
  }

  // ---------- Recording ----------
  async function toggleRecording() {
    if (isRecording) {
      mediaRecorder.stop();
      return;
    }
    stopPlayback();
    try {
      mediaStream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (e) {
      statusEl.textContent = "Microphone access denied.";
      return;
    }
    recordedChunks = [];
    mediaRecorder = new MediaRecorder(mediaStream);
    mediaRecorder.ondataavailable = function (ev) {
      if (ev.data.size > 0) recordedChunks.push(ev.data);
    };
    mediaRecorder.onstop = async function () {
      if (rafId) { cancelAnimationFrame(rafId); rafId = null; }
      if (micSourceNode) { try { micSourceNode.disconnect(); } catch (e) {} micSourceNode = null; }
      analyserNode = null;
      drawWaveform();
      mediaStream.getTracks().forEach(function (t) { t.stop(); });
      const blob = new Blob(recordedChunks, { type: "audio/webm" });
      const arrayBuffer = await blob.arrayBuffer();
      statusEl.textContent = "Recording finished. Decoding...";
      try {
        await loadFromArrayBuffer(arrayBuffer, "Microphone recording");
      } catch (e) {
        statusEl.textContent = "Could not decode recording.";
      }
      try {
        const reader = new FileReader();
        reader.onload = function () {
          recordings.unshift({
            id: Date.now().toString(),
            name: "Recording " + (recordings.length + 1),
            date: new Date().toLocaleString(),
            duration: (audioBuffer ? audioBuffer.duration : 0).toFixed(2),
            dataUrl: reader.result
          });
          saveRecordings();
          statusEl.textContent = "Recording saved to your library!";
        };
        reader.readAsDataURL(blob);
      } catch (e) {}
      recBtn.textContent = "Record";
      recBtn.classList.remove("recording");
      isRecording = false;
    };
    mediaRecorder.start();
    isRecording = true;
    recBtn.textContent = "Stop Recording";
    recBtn.classList.add("recording");
    statusEl.textContent = "Recording... speak into your microphone.";

    // live waveform from the mic
    micSourceNode = audioCtx.createMediaStreamSource(mediaStream);
    analyserNode = audioCtx.createAnalyser();
    analyserNode.fftSize = 2048;
    micSourceNode.connect(analyserNode);
    drawLiveWaveform();
  }

  // ---------- Events ----------
  fileInput.addEventListener("change", function () {
    const file = fileInput.files[0];
    if (!file) return;
    stopPlayback();
    const reader = new FileReader();
    reader.onload = async function () {
      try {
        await loadFromArrayBuffer(reader.result, file.name);
      } catch (e) {
        statusEl.textContent = "Could not decode file: " + file.name;
      }
    };
    reader.readAsArrayBuffer(file);
  });

  recBtn.addEventListener("click", toggleRecording);
  playBtn.addEventListener("click", play);
  stopBtn.addEventListener("click", stop);
})();