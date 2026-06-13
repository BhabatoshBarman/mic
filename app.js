// Service Worker Registration
if ('serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js')
      .then(() => document.getElementById('statusText').innerText = "Live Audio Pro v3.0 Ready")
      .catch(err => console.log('SW Registration Failed', err));
  });
}

// Global UI and Audio Nodes
const audioSelect = document.getElementById('audioSource');
const outputSelect = document.getElementById('audioOutput');
let audioCtx, microphone, stream, audioOutputElement;
let gainNode, pannerNode, delayNode, echoFeedback;
let bassFilter, midFilter, trebleFilter;
let isPlaying = false;

// New Features Global Variables
let analyser, dataArray, mediaRecorder;
let recordedChunks = [];
let compressor;
let animationFrameId; // VU Bars অ্যানিমেশন ট্র্যাকার

// ১. কাস্টম গ্রাফিকাল ১২টি VU অডিও বার ডাইনামিকলি তৈরি করা
const vuContainer = document.getElementById('vuBars');
const totalBars = 12;
if (vuContainer) {
  vuContainer.innerHTML = ''; // ক্লিয়ার করা
  for (let i = 0; i < totalBars; i++) {
    const bar = document.createElement('div');
    bar.className = 'vu-bar';
    vuContainer.appendChild(bar);
  }
}
const vuBarsElements = document.getElementsByClassName('vu-bar');

// ২. স্পটিফাই স্টাইল বটম ট্যাব সুইচিং ফাংশন (Global Scope-এ রাখার জন্য window-তে বাইন্ড করা)
window.switchTab = function(tabId, el) {
  const contents = document.querySelectorAll('.tab-content');
  contents.forEach(content => content.classList.remove('active'));
  
  const navItems = document.querySelectorAll('.nav-item');
  navItems.forEach(item => item.classList.remove('active'));
  
  document.getElementById(tabId).classList.add('active');
  el.classList.add('active');
};

// ৩. অ্যাডভান্সড হার্ডওয়্যার সেটিংস প্যানেল টগল লজিক
const advToggle = document.getElementById('advToggle');
if (advToggle) {
  advToggle.addEventListener('click', function() {
    const advContent = document.getElementById('advContent');
    advContent.classList.toggle('show');
    if (advContent.classList.contains('show')) {
      this.innerHTML = 'Hide Advanced Settings <i class="fa-solid fa-chevron-up"></i>';
    } else {
      this.innerHTML = 'Advanced Hardware Settings <i class="fa-solid fa-chevron-down"></i>';
    }
  });
}

// ৪. ইনপুট এবং আউটপুট উভয় ডিভাইস লিস্ট করার ফাংশন
async function getAudioDevices() {
  try {
    await navigator.mediaDevices.getUserMedia({ audio: true });
    const devices = await navigator.mediaDevices.enumerateDevices();
    
    audioSelect.innerHTML = '';
    outputSelect.innerHTML = '<option value="default">Default Device Speaker</option>';
    
    let micCount = 1;
    let speakerCount = 1;
    
    devices.forEach(device => {
      if (device.kind === 'audioinput') {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.text = device.label || `Microphone ${micCount++}`;
        audioSelect.appendChild(option);
      } else if (device.kind === 'audiooutput') {
        const option = document.createElement('option');
        option.value = device.deviceId;
        option.text = device.label || `Output/Speaker ${speakerCount++}`;
        outputSelect.appendChild(option);
      }
    });
  } catch (err) {
    console.error('Device listing failed: ', err);
    if(document.getElementById('statusText')) {
      document.getElementById('statusText').innerText = "Hardware permission denied!";
    }
  }
}

window.addEventListener('DOMContentLoaded', getAudioDevices);
navigator.mediaDevices.ondevicechange = getAudioDevices;

// ৫. মেইন লাইভ মাইক ইঞ্জিন (START/STOP)
document.getElementById('startBtn').addEventListener('click', async () => {
  const btn = document.getElementById('startBtn');
  const statusBadge = document.getElementById('liveStatus');
  const statusTxt = document.getElementById('statusTxt');
  
  if (!isPlaying) {
    try {
      // ল্যাটেন্সি কমানোর জন্য 'interactive' মোড
      audioCtx = new (window.AudioContext || window.webkitAudioContext)({
        latencyHint: 'interactive' 
      });
      
      const selectedInputId = audioSelect.value;
      const micMode = document.getElementById("micMode").value;
      
      // ১০. ইউজার চয়েস অনুযায়ী Mic Mode (Constraints) কনফিগারেশন
      let audioConstraints = {
        deviceId: selectedInputId ? { exact: selectedInputId } : undefined
      };

      if (micMode === "speech") {
        audioConstraints.echoCancellation = true;
        audioConstraints.noiseSuppression = true;
        audioConstraints.autoGainControl = true;
      } else if (micMode === "noise") {
        audioConstraints.echoCancellation = true;
        audioConstraints.noiseSuppression = true;
        audioConstraints.autoGainControl = false;
      } else {
        // Studio Raw মোড: প্রসেসিং অফ থাকায় সুপার ফাস্ট (No Latency)
        audioConstraints.echoCancellation = false;
        audioConstraints.noiseSuppression = false;
        audioConstraints.autoGainControl = false;
      }
      
      stream = await navigator.mediaDevices.getUserMedia({ audio: audioConstraints });
      microphone = audioCtx.createMediaStreamSource(stream);
      
      // ৪. VU Meter-এর জন্য অ্যানালাইজার সেটআপ
      analyser = audioCtx.createAnalyser();
      analyser.fftSize = 64; // ১২টি বারের রেসপন্সের জন্য ছোট সাইজ বেস্ট
      const bufferLength = analyser.frequencyBinCount;
      dataArray = new Uint8Array(bufferLength);
      microphone.connect(analyser);
      updateVUMeter(); // গ্রাফিকাল লাফানো শুরু
      
      // ৩-ব্যান্ড ইকুয়ালাইজার ফিল্টার তৈরি
      bassFilter = audioCtx.createBiquadFilter();
      bassFilter.type = 'lowshelf';
      bassFilter.frequency.value = 150;
      bassFilter.gain.value = document.getElementById('bassSlider').value;

      midFilter = audioCtx.createBiquadFilter();
      midFilter.type = 'peaking';
      midFilter.frequency.value = 1000;
      midFilter.gain.value = document.getElementById('midSlider').value;

      trebleFilter = audioCtx.createBiquadFilter();
      trebleFilter.type = 'highshelf';
      trebleFilter.frequency.value = 5000;
      trebleFilter.gain.value = document.getElementById('trebleSlider').value;

      gainNode = audioCtx.createGain();
      pannerNode = audioCtx.createStereoPanner();
      delayNode = audioCtx.createDelay();
      echoFeedback = audioCtx.createGain();

      // ২. ডায়নামিক কম্প্রেসর (Dynamics Compressor) নোড
      compressor = audioCtx.createDynamicsCompressor();
      compressor.threshold.value = parseFloat(document.getElementById("compressorSlider").value);
      compressor.knee.value = 30;
      compressor.ratio.value = 12;
      compressor.attack.value = 0.003;
      compressor.release.value = 0.25;

      // স্লাইডার ভ্যালু অ্যাসাইন
      gainNode.gain.value = document.getElementById('gainSlider').value;
      pannerNode.pan.value = document.getElementById('panSlider').value;
      delayNode.delayTime.value = 0.22; // পারফেক্ট রিভার্ব/ইকো ডিলে টাইম
      
      const echoValue = parseFloat(document.getElementById('echoSlider').value);
      echoFeedback.gain.value = echoValue;

      // ইকো লুপ কানেকশন
      delayNode.connect(echoFeedback);
      echoFeedback.connect(delayNode);

      // ৩. নতুন অডিও পাইপলাইন (Mic -> EQ -> Gain -> Compressor -> Panner)
      microphone.connect(bassFilter);
      bassFilter.connect(midFilter);
      midFilter.connect(trebleFilter);
      trebleFilter.connect(gainNode);
      
      gainNode.connect(compressor);
      compressor.connect(pannerNode);
      
      // লাইভ রিভার্ব ইকো ইফেক্ট রাউটিং
      if (echoValue > 0) {
        gainNode.connect(delayNode);
        delayNode.connect(pannerNode);
      }

      // ২. আউটপুট ডিভাইস রাউটিং ইঞ্জিন (setSinkId)
      const selectedOutputId = outputSelect.value;
      const destStream = audioCtx.createMediaStreamDestination();
      pannerNode.connect(destStream);
      
      audioOutputElement = new Audio();
      audioOutputElement.srcObject = destStream.stream;
      
      if (typeof audioOutputElement.setSinkId === 'function' && selectedOutputId !== 'default') {
        await audioOutputElement.setSinkId(selectedOutputId);
        console.log(`Routed output to: ${selectedOutputId}`);
      } else {
        pannerNode.connect(audioCtx.destination);
      }
      
      audioOutputElement.play();

      // UI ৩ডি গ্লো অ্যাক্টিভেশন
      btn.classList.add('playing');
      if (statusBadge) statusBadge.classList.add('active');
      if (statusTxt) statusTxt.innerText = "ON AIR";
      if (document.getElementById('statusText')) {
        document.getElementById('statusText').innerText = "Streaming live audio setup...";
      }
      isPlaying = true;
      
      setupListeners();
    } catch (err) {
      alert("অডিও হার্ডওয়্যার কানেক্ট করা যায়নি! পারমিশন চেক করুন।");
      console.error(err);
    }
  } else {
    // অডিও বন্ধ এবং মেমরি রিলিজ
    if(audioCtx) audioCtx.close();
    if(stream) stream.getTracks().forEach(track => track.stop());
    if(audioOutputElement) audioOutputElement.pause();
    if(animationFrameId) cancelAnimationFrame(animationFrameId); // VU অ্যানিমেশন পজ
    
    // ১২টি অডিও বার রিসেট
    for (let i = 0; i < vuBarsElements.length; i++) {
      vuBarsElements[i].style.height = '5px';
      vuBarsElements[i].style.background = 'rgba(255,255,255,0.1)';
    }
    
    document.getElementById("latencyText").innerText = "Latency: -- ms";
    btn.classList.remove('playing');
    if (statusBadge) statusBadge.classList.remove('active');
    if (statusTxt) statusTxt.innerText = "Ready";
    if (document.getElementById('statusText')) {
      document.getElementById('statusText').innerText = "Mic Stopped.";
    }
    isPlaying = false;
  }
});

// ৫. আপগ্রেডেড ১২টি অ্যানিমেটেড অডিও বার্স রেন্ডারিং ইঞ্জিন
function updateVUMeter() {
  if (!isPlaying || !analyser) return;

  analyser.getByteFrequencyData(dataArray);
  
  // ১২টি পৃথক বারে রিয়েল-টাইম ফ্রিকোয়েন্সি রিডিং ডিস্ট্রিবিউশন
  for (let i = 0; i < vuBarsElements.length; i++) {
    const val = dataArray[i * 2] || 0; 
    const heightPercent = Math.min(Math.max((val / 255) * 100, 15), 100);
    
    vuBarsElements[i].style.height = `${heightPercent}%`;
    
    // হাই ভলিউম ট্রানজিশনে ডায়নামিক কালার চেইঞ্জ এফেক্ট
    if (heightPercent > 80) {
      vuBarsElements[i].style.background = '#ff00ff'; // পিক লেভেলে ম্যাজেন্টা নিয়ন
    } else if (heightPercent > 50) {
      vuBarsElements[i].style.background = '#00ffff'; // মিড লেভেলে সায়ান নিয়ন
    } else {
      vuBarsElements[i].style.background = '#4facfe'; // নরমাল ব্লু নিয়ন
    }
  }
  animationFrameId = requestAnimationFrame(updateVUMeter);
}

// ৬. রিয়েল-টাইম অডিও ল্যাটেন্সি মনিটর (Latency Display)
setInterval(() => {
  if (!isPlaying || !audioCtx) return;
  const latency = (audioCtx.baseLatency || 0) * 1000;
  const el = document.getElementById("latencyText");
  if (el) {
    el.innerText = `Latency : ${latency.toFixed(0)} ms`;
  }
}, 1000);

// ৭. সমস্ত স্লাইডারের ইভেন্ট লিসেনার্স
function setupListeners() {
  document.getElementById('gainSlider').addEventListener('input', (e) => {
    if(gainNode) gainNode.gain.value = e.target.value;
  });
  document.getElementById('panSlider').addEventListener('input', (e) => {
    if(pannerNode) pannerNode.pan.value = e.target.value;
  });
  document.getElementById('bassSlider').addEventListener('input', (e) => {
    if(bassFilter) bassFilter.gain.value = e.target.value;
  });
  document.getElementById('midSlider').addEventListener('input', (e) => {
    if(midFilter) midFilter.gain.value = e.target.value;
  });
  document.getElementById('trebleSlider').addEventListener('input', (e) => {
    if(trebleFilter) trebleFilter.gain.value = e.target.value;
  });
  document.getElementById("compressorSlider").addEventListener("input", (e) => {
    if (compressor) compressor.threshold.value = parseFloat(e.target.value);
  });
  
  // ইকো স্লাইডার ০ হলে লাইন ডিসকানেক্ট করার লজিক
  document.getElementById('echoSlider').addEventListener('input', (e) => {
    const val = parseFloat(e.target.value);
    if(echoFeedback && delayNode && gainNode && pannerNode) {
      echoFeedback.gain.value = val;
      if (val === 0) {
        try { gainNode.disconnect(delayNode); } catch(err){}
      } else {
        try {
          gainNode.connect(delayNode);
          delayNode.connect(pannerNode);
        } catch(err){}
      }
    }
  });
}

// ৮. প্রিসেট সিস্টেম (Preset System)
document.getElementById("presetSelect").addEventListener("change", (e) => {
  const mode = e.target.value;
  
  let bVal = 0, mVal = 0, tVal = 0;

  switch (mode) {
    case "speech": bVal = -5; mVal = 8; tVal = 4; break;
    case "meeting": bVal = -2; mVal = 5; tVal = 2; break;
    case "stage": bVal = 6; mVal = 3; tVal = 6; break;
    case "singing": bVal = 4; mVal = 7; tVal = 5; break;
    case "announcement": bVal = -6; mVal = 10; tVal = 3; break;
    case "child":
    bassFilter.gain.value = -10;
    midFilter.gain.value = 8;
    trebleFilter.gain.value = 12;
    gainNode.gain.value = 1.2;
    break;

case "female":
    bassFilter.gain.value = -5;
    midFilter.gain.value = 5;
    trebleFilter.gain.value = 8;
    gainNode.gain.value = 1;
    break;

case "male":
    bassFilter.gain.value = 8;
    midFilter.gain.value = 4;
    trebleFilter.gain.value = 1;
    gainNode.gain.value = 1.1;
    break;

case "senior":
    bassFilter.gain.value = 2;
    midFilter.gain.value = 10;
    trebleFilter.gain.value = 5;
    gainNode.gain.value = 1.3;
    break;

case "robot":
    bassFilter.gain.value = -6;
    midFilter.gain.value = 12;
    trebleFilter.gain.value = -4;
    echoFeedback.gain.value = 0.15;
    break;

case "deep":
    bassFilter.gain.value = 12;
    midFilter.gain.value = 2;
    trebleFilter.gain.value = -6;
    gainNode.gain.value = 1.2;
    break;
  }

  // ইকুয়ালাইজার ট্যাবের স্লাইডারগুলো সিঙ্ক করা
  document.getElementById('bassSlider').value = bVal;
  document.getElementById('midSlider').value = mVal;
  document.getElementById('trebleSlider').value = tVal;

  // লাইভ ফ্রিকোয়েন্সি আপডেট পুশ
  if (isPlaying && bassFilter && midFilter && trebleFilter) {
    bassFilter.gain.value = bVal;
    midFilter.gain.value = mVal;
    trebleFilter.gain.value = tVal;
  }
});

// ৯. স্টুডিও রেকর্ডিং ইঞ্জিন (HQ Recording System)
const recordBtn = document.getElementById("recordBtn");
if (recordBtn) {
  recordBtn.addEventListener("click", () => {
    if (!isPlaying || !stream) {
      alert("রেকর্ডিং করার আগে দয়া করে 'HOME' ট্যাবে গিয়ে 'LIVE MIC' বোতামটি অন করুন!");
      return;
    }

    if (!mediaRecorder || mediaRecorder.state === "inactive") {
      recordedChunks = [];
      mediaRecorder = new MediaRecorder(stream);

      mediaRecorder.ondataavailable = (e) => {
        if (e.data.size > 0) recordedChunks.push(e.data);
      };

      mediaRecorder.onstop = () => {
        const blob = new Blob(recordedChunks, { type: "audio/webm" });
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `LiveSession_Record_${new Date().toISOString().slice(0,10)}.webm`;
        a.click();
      };

      mediaRecorder.start();
      recordBtn.innerHTML = '<i class="fa-solid fa-stop"></i> STOP RECORDING';
      recordBtn.classList.add('recording');
      document.getElementById('statusText').innerText = "Recording ongoing...";
    } else {
      mediaRecorder.stop();
      recordBtn.innerHTML = '<i class="fa-solid fa-microphone-lines"></i> START HQ RECORDING';
      recordBtn.classList.remove('recording');
      document.getElementById('statusText').innerText = "Recording saved to downloads.";
    }
  });
}