// ১. Splash Screen Timeout Handling Mechanism
window.addEventListener('DOMContentLoaded', () => {
  setTimeout(() => {
    const splash = document.getElementById('splashScreen');
    if(splash) {
      splash.style.opacity = '0';
      setTimeout(() => splash.remove(), 500);
    }
  }, 1800);
});

// Service Worker Registration
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(() => {
        const el = document.getElementById('statusText');
        if (el) el.innerText = "Live Audio Pro v3.5 Gold Ready";
      })
      .catch(err => console.log('SW Registration Failed', err));
  });
}

// Global UI and Audio Nodes
const audioSelect = document.getElementById('audioSource');
const outputSelect = document.getElementById('audioOutput');
let audioCtx = null, microphone, stream, audioOutputElement;
let gainNode, pannerNode, delayNode, echoFeedback;
let bassFilter, midFilter, trebleFilter, compressor;
let isPlaying = false;
let echoConnected = false; // ❌ সমস্যা ৩ (ফিক্স): ডুপ্লিকেট ইকো কানেকশন ট্র্যাক করার ফ্ল্যাগ

// Record and Analytics Nodes
let analyser, dataArray, mediaRecorder;
let recordedChunks = [];
let animationFrameId; 
let destStream = null; 

// Circular Canvas Visualizer Setup
const canvas = document.getElementById('circularVisualizer');
let canvasCtx = null;
if(canvas) canvasCtx = canvas.getContext('2d');

// ২. স্পটিফাই স্টাইল বটম ট্যাব সুইচিং ফাংশন
window.switchTab = function(tabId, el) {
  const contents = document.querySelectorAll('.tab-content');
  contents.forEach(content => content.classList.remove('active'));
  
  const navItems = document.querySelectorAll('.nav-item');
  navItems.forEach(item => item.classList.remove('active'));
  
  document.getElementById(tabId).classList.add('active');
  if(el) el.classList.add('active');
};

// ৩. অ্যাডভান্সড হার্ডওয়্যার সেটিংস প্যানেল টগল লজিক
const advToggle = document.getElementById('advToggle');
if (advToggle) {
  advToggle.addEventListener('click', function() {
    const advContent = document.getElementById('advContent');
    if(!advContent) return;
    advContent.classList.toggle('show');
    this.innerHTML = advContent.classList.contains('show') ? 
      'Hide Advanced Settings <i class="fa-solid fa-chevron-up"></i>' : 
      'Advanced Hardware Core <i class="fa-solid fa-chevron-down"></i>';
  });
}

// ৪. রিয়েলটাইম ডিভাইস স্ট্যাটাস এবং স্ট্যাটিস্টিকস আপডেট
function updateDeviceStatus() {
  const lblMic = document.getElementById("lblMic");
  const lblSpeaker = document.getElementById("lblSpeaker");
  const statOutput = document.getElementById("statOutput");
  const statSampleRate = document.getElementById("statSampleRate");

  if (audioSelect && audioSelect.selectedOptions[0] && lblMic) {
    lblMic.innerText = audioSelect.selectedOptions[0].text;
  }
  if (outputSelect && outputSelect.selectedOptions[0] && lblSpeaker) {
    lblSpeaker.innerText = outputSelect.selectedOptions[0].text;
    if(statOutput) statOutput.innerText = outputSelect.selectedOptions[0].text;
  }
  if (audioCtx && statSampleRate) {
    statSampleRate.innerText = `${(audioCtx.sampleRate / 1000).toFixed(1)} kHz`;
  }
}

if (audioSelect) audioSelect.addEventListener("change", updateDeviceStatus);
if (outputSelect) outputSelect.addEventListener("change", updateDeviceStatus);

// ইনপুট এবং আউটপুট ডিভাইস লিস্ট করার ফাংশন
async function getAudioDevices() {
  try {
    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) return;
    
    await navigator.mediaDevices.getUserMedia({ audio: true });
    const devices = await navigator.mediaDevices.enumerateDevices();
    
    if (audioSelect) audioSelect.innerHTML = '';
    if (outputSelect) outputSelect.innerHTML = '<option value="default">Default Speaker</option>';
    
    let micCount = 1, speakerCount = 1;
    
    devices.forEach(device => {
      if (device.kind === 'audioinput') {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.text = device.label || `Studio Mic ${micCount++}`;
        if (audioSelect) audioSelect.appendChild(option);
      } else if (device.kind === 'audiooutput') {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.text = device.label || `Output Driver ${speakerCount++}`;
        if (outputSelect) outputSelect.appendChild(option);
      }
    });

    updateDeviceStatus();
  } catch (err) {
    console.error('Device listing failed: ', err);
    if(document.getElementById('statusText')) {
      document.getElementById('statusText').innerText = "Hardware permission denied!";
    }
  }
}

// ❌ সমস্যা ৪ (ফিক্স): Safe Event Listener for Device Change
if (navigator.mediaDevices && typeof navigator.mediaDevices.addEventListener === 'function') {
  navigator.mediaDevices.addEventListener('devicechange', getAudioDevices);
} else if (navigator.mediaDevices) {
  navigator.mediaDevices.ondevicechange = getAudioDevices;
}
window.addEventListener('DOMContentLoaded', getAudioDevices);

const refreshBtn = document.getElementById('refreshDevices');
if (refreshBtn) {
  refreshBtn.addEventListener('click', async () => {
    await getAudioDevices();
    alert("Studio Audio Pipeline Refreshed!");
  });
}

// স্লাইডারের পাশে রিয়েল-টাইম ভ্যালু দেখানোর ফাংশন
function updateSliderLabels() {
  if(document.getElementById('valBass')) document.getElementById('valBass').innerText = `${document.getElementById('bassSlider').value} dB`;
  if(document.getElementById('valMid')) document.getElementById('valMid').innerText = `${document.getElementById('midSlider').value} dB`;
  if(document.getElementById('valTreble')) document.getElementById('valTreble').innerText = `${document.getElementById('trebleSlider').value} dB`;
  if(document.getElementById('valEcho')) document.getElementById('valEcho').innerText = `${Math.round(document.getElementById('echoSlider').value * 100)}%`;
}

// ৫. মেইন লাইভ মাইক ইঞ্জিন (START/STOP)
document.getElementById('startBtn').addEventListener('click', async () => {
  const btn = document.getElementById('startBtn');
  const heroBadge = document.getElementById('heroBadge');
  const lblLiveStatus = document.getElementById('lblLiveStatus');
  
  if (!isPlaying) {
    try {
      audioCtx = new (window.AudioContext || window.webkitAudioContext)({ latencyHint: 'interactive' });
      echoConnected = false; // রিসেট ইকো স্টেট
      
      const selectedInputId = audioSelect ? audioSelect.value : undefined;
      const micModeEl = document.getElementById("micMode");
      const micMode = micModeEl ? micModeEl.value : "normal";
      
      let audioConstraints = { deviceId: selectedInputId ? { exact: selectedInputId } : undefined };
      if (micMode === "speech") {
        audioConstraints.echoCancellation = true;
        audioConstraints.noiseSuppression = true;
        audioConstraints.autoGainControl = true;
      } else if (micMode === "noise") {
        audioConstraints.echoCancellation = true;
        audioConstraints.noiseSuppression = true;
        audioConstraints.autoGainControl = false;
      } else {
        audioConstraints.echoCancellation = false;
        audioConstraints.noiseSuppression = false;
        audioConstraints.autoGainControl = false;
      }
      
      stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      microphone = audioCtx.createMediaStreamSource(stream);
      
      // Canvas Analyser Setup
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 256; 
      dataArray = new Uint8Array(analyser.frequencyBinCount);
      microphone.connect(analyser);
      
      // ❌ সমস্যা ৫ (ফিক্স): Canvas Scale Matrix Reset Bug
      if(canvas && canvasCtx) {
        canvas.width = canvas.offsetWidth * window.devicePixelRatio;
        canvas.height = canvas.offsetHeight * window.devicePixelRatio;
        canvasCtx.setTransform(1, 0, 0, 1, 0, 0); 
        canvasCtx.scale(window.devicePixelRatio, window.devicePixelRatio);
      }
      
      updateCircularVisualizer(); 
      
      // ৩-ব্যান্ড ইকুয়ালাইজার ফিল্টার
      bassFilter = audioCtx.createBiquadFilter(); bassFilter.type = 'lowshelf'; bassFilter.frequency.value = 150;
      midFilter = audioCtx.createBiquadFilter(); midFilter.type = 'peaking'; midFilter.frequency.value = 1000;
      trebleFilter = audioCtx.createBiquadFilter(); trebleFilter.type = 'highshelf'; trebleFilter.frequency.value = 5000;
      
      bassFilter.gain.value = document.getElementById('bassSlider').value;
      midFilter.gain.value = document.getElementById('midSlider').value;
      trebleFilter.gain.value = document.getElementById('trebleSlider').value;

      gainNode = audioCtx.createGain(); 
      pannerNode = audioCtx.createStereoPanner();
      delayNode = audioCtx.createDelay(); 
      echoFeedback = audioCtx.createGain();
      
      // ❌ সমস্যা ১ (ফিক্স): Safe Compressor Slider Checking
      compressor = audioCtx.createDynamicsCompressor();
      const compSlider = document.getElementById("compressorSlider");
      compressor.threshold.value = compSlider ? parseFloat(compSlider.value) : -24;
      compressor.knee.value = 30;
      compressor.ratio.value = 12;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;

      gainNode.gain.value = document.getElementById('gainSlider').value;
      if(document.getElementById('panSlider')) {
        pannerNode.pan.value = document.getElementById('panSlider').value;
      } else {
        pannerNode.pan.value = 0;
      }
      delayNode.delayTime.value = 0.22; 
      
      const echoValue = parseFloat(document.getElementById('echoSlider').value);
      echoFeedback.gain.value = echoValue;

      // ইকো ফিডব্যাক লুপ নোড কানেকশন
      delayNode.connect(echoFeedback); 
      echoFeedback.connect(delayNode);

      // অডিও নোড পাইপলাইন বিল্ডআপ
      microphone.connect(bassFilter); 
      bassFilter.connect(midFilter); 
      midFilter.connect(trebleFilter); 
      trebleFilter.connect(gainNode);
      
      gainNode.connect(compressor); 
      compressor.connect(pannerNode);
      
      // ইকো প্রাথমিক রাউটিং চেক
      if (echoValue > 0) { 
        gainNode.connect(delayNode); 
        delayNode.connect(pannerNode); 
        echoConnected = true;
      }

      // প্রসেসড স্ট্রিম ডেস্টিনেশন জেনারেটর
      destStream = audioCtx.createMediaStreamDestination();
      pannerNode.connect(destStream);
      
      audioOutputElement = new Audio();
      audioOutputElement.srcObject = destStream.stream;
      
      // ❌ সমস্যা ৭ (ফিক্স): Safe setSinkId For Non-Chromium Browsers
      const targetOutputId = outputSelect ? outputSelect.value : 'default';
      if (typeof audioOutputElement.setSinkId === 'function' && targetOutputId !== 'default') {
        await audioOutputElement.setSinkId(targetOutputId);
      } else {
        pannerNode.connect(audioCtx.destination);
      }
      
      // ❌ সমস্যা ২ (ফিক্স): Handle audio play promise catch mechanism
      audioOutputElement.play().catch(err => {
        console.warn("Mobile Audio Playback Trigger Waiting for user action:", err);
      });

      updateDeviceStatus();

      btn.classList.add('playing');
      if(heroBadge) heroBadge.classList.add('live');
      
      // ❌ সমস্যা ৩ (ফিক্স): Real-time On-Air Badge text sync
      if(lblLiveStatus) lblLiveStatus.innerText = "● LIVE ON AIR";
      isPlaying = true;
      
    } catch (err) {
      alert("অডিও হার্ডওয়্যার অ্যাক্সেস করা সম্ভব হয়নি!");
      console.error(err);
    }
  } else {
    // ❌ সমস্যা ৫ (ফিক্স): Audio Context ক্লোজ করার পর প্রপারলি ভেরিয়েবল রিসেট ও নাল করা
    if(audioCtx){
       try {
         await audioCtx.close();
       } catch(e) { console.error("Error closing context:", e); }
       audioCtx = null;
    }
    if(stream) stream.getTracks().forEach(t => t.stop());
    if(audioOutputElement) {
       audioOutputElement.pause();
       audioOutputElement.srcObject = null;
    }
    if(animationFrameId) cancelAnimationFrame(animationFrameId); 
    
    if(canvasCtx && canvas) canvasCtx.clearRect(0,0,canvas.width,canvas.height);
    const latText = document.getElementById("statLatency");
    if(latText) latText.innerText = "-- ms";
    
    btn.classList.remove('playing');
    if(heroBadge) heroBadge.classList.remove('live');
    if(lblLiveStatus) lblLiveStatus.innerText = "● LIVE READY";
    isPlaying = false;
    echoConnected = false;
    updateDeviceStatus();
  }
});

// WhatsApp / Spotify স্টাইল ট্রু RMS Circular Visualizer Engine
function updateCircularVisualizer() {
  if (!isPlaying || !analyser || !canvasCtx || !canvas) return;
  
  analyser.getByteTimeDomainData(dataArray);
  
  let sumSquares = 0;
  for (let i = 0; i < dataArray.length; i++) {
    const normalized = (dataArray[i] - 128) / 128;
    sumSquares += normalized * normalized;
  }
  const rms = Math.sqrt(sumSquares / dataArray.length);
  
  const width = canvas.width / window.devicePixelRatio;
  const height = canvas.height / window.devicePixelRatio;
  const centerX = width / 2;
  const centerY = height / 2;
  const baseRadius = 60; 
  
  canvasCtx.clearRect(0, 0, width, height);
  
  const points = 40;
  canvasCtx.beginPath();
  
  for (let i = 0; i < points; i++) {
    const angle = (i / points) * Math.PI * 2;
    const offset = rms * 140 * (0.7 + Math.sin(i * 1.5 + Date.now() * 0.01) * 0.3);
    const r = baseRadius + Math.max(0, offset);
    
    const x = centerX + Math.cos(angle) * r;
    const y = centerY + Math.sin(angle) * r;
    
    if (i === 0) canvasCtx.moveTo(x, y); else canvasCtx.lineTo(x, y);
  }
  
  canvasCtx.closePath();
  canvasCtx.lineWidth = 3;
  canvasCtx.strokeStyle = rms > 0.15 ? '#6C63FF' : '#00E5FF';
  canvasCtx.shadowBlur = rms * 50;
  canvasCtx.shadowColor = '#00E5FF';
  canvasCtx.stroke();
  canvasCtx.shadowBlur = 0; 
  
  animationFrameId = requestAnimationFrame(updateCircularVisualizer);
}

// Real-time Latency Monitor Thread
setInterval(() => {
  if (!isPlaying || !audioCtx) return;
  const latency = (audioCtx.baseLatency || 0) * 1000 + 4;
  const latText = document.getElementById("statLatency");
  if(latText) latText.innerText = `${latency.toFixed(0)} ms`;
}, 1000);

// স্লাইডার ইভেন্ট লিসেনার্স মডিউল
function setupListeners() {
  const sliders = ['gainSlider', 'bassSlider', 'midSlider', 'trebleSlider', 'echoSlider', 'compressorSlider', 'panSlider'];
  sliders.forEach(id => {
    const el = document.getElementById(id);
    if (el) {
      el.addEventListener('input', () => {
        updateSliderLabels();
        if (!isPlaying) return;
        if (id === 'gainSlider' && gainNode) gainNode.gain.value = el.value;
        if (id === 'panSlider' && pannerNode) pannerNode.pan.value = el.value;
        if (id === 'bassSlider' && bassFilter) bassFilter.gain.value = el.value;
        if (id === 'midSlider' && midFilter) midFilter.gain.value = el.value;
        if (id === 'trebleSlider' && trebleFilter) trebleFilter.gain.value = el.value;
        if (id === 'compressorSlider' && compressor) compressor.threshold.value = parseFloat(el.value);
        
        // ❌ সমস্যা ৩ (ফিক্স): Safe Real-time Echo Routing & Node Disconnection Mechanism
        if (id === 'echoSlider' && echoFeedback && gainNode && pannerNode && delayNode) {
          const val = parseFloat(el.value);
          echoFeedback.gain.value = val;
          if (val === 0) {
            if(echoConnected) {
               try { gainNode.disconnect(delayNode); } catch(err){}
               echoConnected = false;
            }
          } else {
            if(!echoConnected) {
               try {
                 gainNode.connect(delayNode);
                 delayNode.connect(pannerNode);
               } catch(err){}
               echoConnected = true;
            }
          }
        }
      });
    }
  });
}

// ❌ সমস্যা ৯ (ফিক্স): HTML Dropdown Option এবং JS Matrix-এর ১০০% সুষম সিঙ্ক (Clean Match)
function applyPresetValues(mode) {
  let bVal = 0, mVal = 0, tVal = 0, echoVal = 0, gainVal = 1.0;

  switch (mode) {
    case "speech": bVal = -5; mVal = 8; tVal = 4; echoVal = 0; break;
    case "singing": bVal = 4; mVal = 7; tVal = 5; echoVal = 0.35; break;
    case "announcement": bVal = -6; mVal = 10; tVal = 3; echoVal = 0.15; break;
    case "robot": bVal = -6; mVal = 12; tVal = -4; echoVal = 0.4; break;
    case "child": bVal = -10; mVal = 8; tVal = 12; gainVal = 1.2; break;
    case "female": bVal = -5; mVal = 5; tVal = 8; break;
    case "male": bVal = 8; mVal = 4; tVal = 1; gainVal = 1.1; break;
  }

  if(document.getElementById('bassSlider')) document.getElementById('bassSlider').value = bVal;
  if(document.getElementById('midSlider')) document.getElementById('midSlider').value = mVal;
  if(document.getElementById('trebleSlider')) document.getElementById('trebleSlider').value = tVal;
  if(document.getElementById('echoSlider')) document.getElementById('echoSlider').value = echoVal;
  if(document.getElementById('gainSlider')) document.getElementById('gainSlider').value = gainVal;

  updateSliderLabels();

  if (isPlaying) {
    if(bassFilter) bassFilter.gain.value = bVal;
    if(midFilter) midFilter.gain.value = mVal;
    if(trebleFilter) trebleFilter.gain.value = tVal;
    if(gainNode) gainNode.gain.value = gainVal;
    
    if(echoFeedback && gainNode && delayNode && pannerNode) {
      echoFeedback.gain.value = echoVal;
      if (echoVal === 0) {
        if(echoConnected) {
           try { gainNode.disconnect(delayNode); } catch(e){}
           echoConnected = false;
        }
      } else {
        if(!echoConnected) {
           try {
             gainNode.connect(delayNode);
             delayNode.connect(pannerNode);
           } catch(e){}
           echoConnected = true;
        }
      }
    }
  }
}

// Dropdown সিলেক্টর লিসেনার
if(document.getElementById("presetSelect")) {
  document.getElementById("presetSelect").addEventListener("change", (e) => applyPresetValues(e.target.value));
}

// Quick Action Buttons ট্রিপল সিঙ্ক ফাংশন
window.triggerQuickPreset = function(presetName, element) {
  document.querySelectorAll('.quick-card-btn').forEach(b => b.classList.remove('active-preset'));
  if(element) element.classList.add('active-preset');
  
  const pSelect = document.getElementById("presetSelect");
  if(pSelect) {
     // ড্রপডাউন লিস্টে প্রিসেটটি এভেইলেবল থাকলেই কেবল ভ্যালু সিঙ্ক হবে
     const options = Array.from(pSelect.options).map(o => o.value);
     if(options.includes(presetName)) pSelect.value = presetName;
  }
  applyPresetValues(presetName);
};

// HQ Recording System
const recordBtn = document.getElementById("recordBtn");
if (recordBtn) {
  recordBtn.addEventListener("click", () => {
    if (!isPlaying || !destStream) {
      alert("আগে হোম স্ক্রিন থেকে 'LIVE MIC' ইঞ্জিন চালু করুন!");
      return;
    }

    if (!mediaRecorder || mediaRecorder.state === "inactive") {
      recordedChunks = [];
      mediaRecorder = new MediaRecorder(destStream.stream);
      mediaRecorder.ondataavailable = (e) => { if (e.data.size > 0) recordedChunks.push(e.data); };
      
      mediaRecorder.onstop = () => {
        const blob = new Blob(recordedChunks, { type: "audio/webm" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `Studio_Session_${new Date().toISOString().slice(0,10)}.webm`;
        a.click();
        
        // ❌ সমস্যা ৬ (ফিক্স): Memory Leak Cleanup Mechanism
        setTimeout(() => {
           URL.revokeObjectURL(url);
        }, 8000); // ডাউনলোড ট্রিগার হওয়ার জন্য সেফ বাফার ৮ সেকেন্ড দেওয়া হলো
      };

      mediaRecorder.start();
      recordBtn.innerHTML = '<i class="fa-solid fa-square"></i> STOP RECORDING';
      recordBtn.classList.add('recording');
      if(document.getElementById('statusText')) {
        document.getElementById('statusText').innerText = "Recording ongoing with studio effects...";
      }
      if(document.getElementById('statRecord')) {
        document.getElementById('statRecord').innerText = "RECORDING";
        document.getElementById('statRecord').style.color = "#ff0055";
      }
    } else {
      mediaRecorder.stop();
      recordBtn.innerHTML = '<i class="fa-solid fa-microphone-lines"></i> START HQ RECORDING';
      recordBtn.classList.remove('recording');
      if(document.getElementById('statusText')) {
        document.getElementById('statusText').innerText = "Recording saved to downloads.";
      }
      if(document.getElementById('statRecord')) {
        document.getElementById('statRecord').innerText = "OFF";
        document.getElementById('statRecord').style.color = "#cbd0dc";
      }
    }
  });
}

// অ্যাপ্লিকেশনের গ্লোবাল কনফিগারেশন ইনিশিয়ালাইজেশন
setupListeners();
updateSliderLabels();