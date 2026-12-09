/**
 * Voice advisor widget — streams live audio to the xAI realtime voice agent.
 *
 * The browser never sees XAI_API_KEY. /api/voice-token mints a short-lived
 * ephemeral client secret, which is passed to xAI in the WebSocket subprotocol
 * slot (browsers cannot set an Authorization header on a WebSocket).
 *
 * Audio is Linear16 little-endian PCM at 24 kHz in both directions, which is
 * the xAI default and avoids resampling on their side.
 */
(function () {
  'use strict';

  var AGENT_WS_URL = 'wss://api.x.ai/v1/realtime?agent_id=agent_w71FzV4HckSEQfSX';
  var TOKEN_ENDPOINT = '/api/voice-token';
  var SAMPLE_RATE = 24000;

  // Audio is scheduled slightly ahead of the clock so network jitter doesn't
  // produce gaps between consecutive chunks.
  var PLAYBACK_LEAD_SECONDS = 0.08;

  /* ---------------------------------------------------------------- helpers */

  function encodeBase64(bytes) {
    var out = '';
    var CHUNK = 0x8000; // apply() blows the stack on very large arrays
    for (var i = 0; i < bytes.length; i += CHUNK) {
      out += String.fromCharCode.apply(null, bytes.subarray(i, i + CHUNK));
    }
    return btoa(out);
  }

  function decodeBase64ToInt16(b64) {
    var binary = atob(b64);
    var bytes = new Uint8Array(binary.length);
    for (var i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
    // Guard against a stray odd byte count rather than letting the view throw.
    return new Int16Array(bytes.buffer, 0, bytes.length >> 1);
  }

  function floatToInt16(input) {
    var out = new Int16Array(input.length);
    for (var i = 0; i < input.length; i++) {
      var s = input[i];
      if (s > 1) s = 1;
      else if (s < -1) s = -1;
      out[i] = s < 0 ? s * 0x8000 : s * 0x7fff;
    }
    return out;
  }

  /** Linear resample, used only when the browser refuses a 24 kHz context. */
  function resample(input, fromRate, toRate) {
    if (fromRate === toRate) return input;
    var ratio = fromRate / toRate;
    var length = Math.round(input.length / ratio);
    var out = new Float32Array(length);
    for (var i = 0; i < length; i++) {
      var pos = i * ratio;
      var idx = Math.floor(pos);
      var frac = pos - idx;
      var a = input[idx] || 0;
      var b = idx + 1 < input.length ? input[idx + 1] : a;
      out[i] = a + (b - a) * frac;
    }
    return out;
  }

  // Runs on the audio thread: batches raw frames into ~50 ms blocks so we send
  // a reasonable number of WebSocket messages per second.
  var WORKLET_SOURCE = [
    'class AgitCapture extends AudioWorkletProcessor {',
    '  constructor() { super(); this._parts = []; this._count = 0; this._target = 1200; }',
    '  process(inputs) {',
    '    const ch = inputs[0] && inputs[0][0];',
    '    if (ch && ch.length) {',
    '      this._parts.push(new Float32Array(ch));',
    '      this._count += ch.length;',
    '      if (this._count >= this._target) {',
    '        const merged = new Float32Array(this._count);',
    '        let offset = 0;',
    '        for (const part of this._parts) { merged.set(part, offset); offset += part.length; }',
    '        this._parts = []; this._count = 0;',
    '        this.port.postMessage(merged, [merged.buffer]);',
    '      }',
    '    }',
    '    return true;',
    '  }',
    '}',
    "registerProcessor('agit-capture', AgitCapture);",
  ].join('\n');

  /* ------------------------------------------------------------------ state */

  var els = {};
  var ws = null;
  var audioCtx = null;
  var micStream = null;
  var micNode = null;
  var workletNode = null;
  var outputGain = null;
  var workletUrl = null;

  var playHead = 0;
  var activeSources = [];
  var state = 'idle'; // idle | connecting | live | closing
  var muted = false;
  var greeted = false; // guards the one-shot opening line
  var agentLine = null; // the transcript bubble currently being streamed into
  var userLine = null;

  /* --------------------------------------------------------------------- UI */

  function setStatus(text, tone) {
    if (!els.status) return;
    els.status.textContent = text;
    els.status.dataset.tone = tone || 'neutral';
  }

  function setState(next) {
    state = next;
    if (els.panel) els.panel.dataset.state = next;
    if (els.launcher) els.launcher.dataset.state = next;
  }

  function openPanel() {
    els.panel.classList.add('is-open');
    els.launcher.setAttribute('aria-expanded', 'true');
  }

  function closePanel() {
    els.panel.classList.remove('is-open');
    els.launcher.setAttribute('aria-expanded', 'false');
  }

  function clearTranscript() {
    els.transcript.innerHTML = '';
    agentLine = null;
    userLine = null;
  }

  function appendTo(role, text, replace) {
    var ref = role === 'agent' ? agentLine : userLine;
    if (!ref) {
      ref = document.createElement('div');
      ref.className = 'va-line va-line--' + role;
      var who = document.createElement('span');
      who.className = 'va-who';
      who.textContent = role === 'agent' ? 'Advisor' : 'You';
      var body = document.createElement('p');
      body.className = 'va-said';
      ref.appendChild(who);
      ref.appendChild(body);
      els.transcript.appendChild(ref);
      if (role === 'agent') agentLine = ref;
      else userLine = ref;
    }
    var p = ref.querySelector('.va-said');
    if (replace) p.textContent = text;
    else p.textContent += text;
    els.transcript.scrollTop = els.transcript.scrollHeight;
  }

  function finishLines() {
    agentLine = null;
    userLine = null;
  }

  /* ------------------------------------------------------------- audio out  */

  function stopPlayback() {
    for (var i = 0; i < activeSources.length; i++) {
      try {
        activeSources[i].stop();
      } catch (e) {
        /* already finished */
      }
    }
    activeSources = [];
    playHead = 0;
  }

  function enqueueAudio(int16) {
    if (!audioCtx || !int16.length) return;

    var floats = new Float32Array(int16.length);
    for (var i = 0; i < int16.length; i++) floats[i] = int16[i] / 32768;

    // Declaring the buffer at 24 kHz lets the context resample it for us if the
    // hardware is running at a different rate.
    var buffer = audioCtx.createBuffer(1, floats.length, SAMPLE_RATE);
    buffer.copyToChannel(floats, 0);

    var source = audioCtx.createBufferSource();
    source.buffer = buffer;
    source.connect(outputGain);

    var now = audioCtx.currentTime;
    if (playHead < now) playHead = now + PLAYBACK_LEAD_SECONDS;
    source.start(playHead);
    playHead += buffer.duration;

    activeSources.push(source);
    source.onended = function () {
      var idx = activeSources.indexOf(source);
      if (idx > -1) activeSources.splice(idx, 1);
    };
  }

  /* -------------------------------------------------------------- audio in  */

  function sendAudio(floats) {
    if (!ws || ws.readyState !== WebSocket.OPEN || muted) return;

    var prepared = resample(floats, audioCtx.sampleRate, SAMPLE_RATE);
    var pcm = floatToInt16(prepared);
    ws.send(
      JSON.stringify({
        type: 'input_audio_buffer.append',
        audio: encodeBase64(new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)),
      })
    );
  }

  async function startCapture() {
    micStream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });

    var Ctor = window.AudioContext || window.webkitAudioContext;
    audioCtx = new Ctor({ sampleRate: SAMPLE_RATE });
    if (audioCtx.state === 'suspended') await audioCtx.resume();

    outputGain = audioCtx.createGain();
    outputGain.connect(audioCtx.destination);

    if (!workletUrl) {
      workletUrl = URL.createObjectURL(
        new Blob([WORKLET_SOURCE], { type: 'application/javascript' })
      );
    }
    await audioCtx.audioWorklet.addModule(workletUrl);

    micNode = audioCtx.createMediaStreamSource(micStream);
    workletNode = new AudioWorkletNode(audioCtx, 'agit-capture');
    workletNode.port.onmessage = function (event) {
      sendAudio(event.data);
    };
    micNode.connect(workletNode);
    // The worklet emits no audio, but some browsers idle a graph that is not
    // connected to the destination.
    workletNode.connect(audioCtx.destination);
  }

  function teardownAudio() {
    stopPlayback();
    if (workletNode) {
      workletNode.port.onmessage = null;
      try {
        workletNode.disconnect();
      } catch (e) {}
      workletNode = null;
    }
    if (micNode) {
      try {
        micNode.disconnect();
      } catch (e) {}
      micNode = null;
    }
    if (micStream) {
      micStream.getTracks().forEach(function (t) {
        t.stop();
      });
      micStream = null;
    }
    if (audioCtx) {
      audioCtx.close().catch(function () {});
      audioCtx = null;
    }
    outputGain = null;
  }

  /* ---------------------------------------------------------------- session */

  async function fetchToken() {
    var res = await fetch(TOKEN_ENDPOINT, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: '{}',
    });
    var data = await res.json().catch(function () {
      return {};
    });
    if (!res.ok || !data.token) {
      var err = new Error(data.message || 'Could not start the voice session.');
      err.userFacing = data.message;
      throw err;
    }
    return data.token;
  }

  function configureSession() {
    // Voice and instructions come from the configured agent; we only declare the
    // audio contract and ask for transcription of the caller's speech.
    ws.send(
      JSON.stringify({
        type: 'session.update',
        session: {
          audio: {
            input: {
              format: { type: 'audio/pcm', rate: SAMPLE_RATE },
              transcription: { model: 'grok-transcribe' },
            },
            output: { format: { type: 'audio/pcm', rate: SAMPLE_RATE } },
          },
        },
      })
    );
  }

  /**
   * Nudge the agent into speaking first. Without an initial item the session
   * sits silent until the caller talks, which reads as a broken widget. This
   * kickoff message is never rendered: the transcript only shows agent deltas
   * and transcriptions of real speech.
   */
  function sendGreeting() {
    if (greeted) return;
    greeted = true;
    ws.send(
      JSON.stringify({
        type: 'conversation.item.create',
        item: {
          type: 'message',
          role: 'user',
          content: [{ type: 'input_text', text: 'Hello!' }],
        },
      })
    );
    ws.send(JSON.stringify({ type: 'response.create' }));
  }

  function handleEvent(event) {
    switch (event.type) {
      case 'session.created':
      case 'session.updated':
        if (state !== 'live') {
          setState('live');
          setStatus('Listening — go ahead and speak', 'live');
        }
        sendGreeting();
        break;

      case 'input_audio_buffer.speech_started':
        // Barge-in: the caller interrupted, so drop any audio still queued.
        stopPlayback();
        finishLines();
        setStatus('Listening…', 'live');
        break;

      case 'input_audio_buffer.speech_stopped':
        setStatus('Thinking…', 'live');
        break;

      case 'conversation.item.input_audio_transcription.updated':
        if (event.transcript) appendTo('user', event.transcript, true);
        break;

      case 'conversation.item.input_audio_transcription.completed':
        if (event.transcript) appendTo('user', event.transcript, true);
        userLine = null;
        break;

      case 'response.created':
        setStatus('Advisor is speaking', 'live');
        break;

      case 'response.output_audio_transcript.delta':
        if (event.delta) appendTo('agent', event.delta, false);
        break;

      case 'response.output_audio.delta':
        if (event.delta) enqueueAudio(decodeBase64ToInt16(event.delta));
        break;

      case 'response.done':
        finishLines();
        setStatus('Listening — go ahead and speak', 'live');
        break;

      case 'error':
        // Most realtime errors are recoverable and the socket stays open, so
        // surface the problem without tearing the call down.
        console.error('voice agent error', event.error || event);
        setStatus('Hmm, something glitched. Keep talking or restart.', 'warn');
        break;
    }
  }

  async function startCall() {
    if (state === 'connecting' || state === 'live') return;

    openPanel();
    clearTranscript();
    greeted = false;
    setState('connecting');
    setStatus('Connecting…', 'neutral');

    var token;
    try {
      token = await fetchToken();
    } catch (err) {
      setState('idle');
      setStatus(err.userFacing || 'Voice chat is unavailable right now.', 'error');
      return;
    }

    try {
      await startCapture();
    } catch (err) {
      console.error('microphone unavailable', err);
      setState('idle');
      setStatus('Microphone access is needed for voice chat.', 'error');
      return;
    }

    try {
      ws = new WebSocket(AGENT_WS_URL, ['xai-client-secret.' + token]);
    } catch (err) {
      console.error('could not open socket', err);
      teardownAudio();
      setState('idle');
      setStatus('Voice chat is unavailable right now.', 'error');
      return;
    }

    ws.onopen = function () {
      configureSession();
    };

    ws.onmessage = function (raw) {
      var event;
      try {
        event = JSON.parse(raw.data);
      } catch (e) {
        return;
      }
      handleEvent(event);
    };

    ws.onerror = function () {
      if (state === 'closing') return;
      setStatus('Connection problem. Please try again.', 'error');
    };

    ws.onclose = function () {
      if (state === 'closing') return;
      endCall(true);
      setStatus('Call ended.', 'neutral');
    };
  }

  function endCall(keepStatus) {
    setState('closing');
    if (ws) {
      ws.onclose = null;
      ws.onerror = null;
      ws.onmessage = null;
      if (ws.readyState === WebSocket.OPEN || ws.readyState === WebSocket.CONNECTING) {
        try {
          ws.close();
        } catch (e) {}
      }
      ws = null;
    }
    teardownAudio();
    muted = false;
    if (els.mute) {
      els.mute.setAttribute('aria-pressed', 'false');
      els.mute.textContent = 'Mute';
    }
    setState('idle');
    if (!keepStatus) setStatus('Call ended.', 'neutral');
  }

  function toggleMute() {
    if (!micStream) return;
    muted = !muted;
    micStream.getAudioTracks().forEach(function (track) {
      track.enabled = !muted;
    });
    els.mute.setAttribute('aria-pressed', muted ? 'true' : 'false');
    els.mute.textContent = muted ? 'Unmute' : 'Mute';
    setStatus(muted ? 'Microphone muted' : 'Listening — go ahead and speak', muted ? 'warn' : 'live');
  }

  /* -------------------------------------------------------------- bootstrap */

  function init() {
    els.launcher = document.getElementById('vaLauncher');
    els.panel = document.getElementById('vaPanel');
    els.status = document.getElementById('vaStatus');
    els.transcript = document.getElementById('vaTranscript');
    els.start = document.getElementById('vaStart');
    els.mute = document.getElementById('vaMute');
    els.end = document.getElementById('vaEnd');
    els.close = document.getElementById('vaClose');

    if (!els.launcher || !els.panel) return;

    var supported =
      !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia) &&
      !!(window.AudioContext || window.webkitAudioContext) &&
      typeof AudioWorkletNode !== 'undefined' &&
      'WebSocket' in window;

    if (!supported) {
      els.launcher.hidden = true;
      return;
    }

    els.launcher.addEventListener('click', function () {
      if (els.panel.classList.contains('is-open')) {
        closePanel();
      } else {
        openPanel();
      }
    });

    els.start.addEventListener('click', startCall);
    els.mute.addEventListener('click', toggleMute);
    els.end.addEventListener('click', function () {
      endCall();
    });
    els.close.addEventListener('click', function () {
      if (state === 'live' || state === 'connecting') endCall();
      closePanel();
    });

    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && els.panel.classList.contains('is-open')) {
        if (state === 'live' || state === 'connecting') endCall();
        closePanel();
      }
    });

    window.addEventListener('pagehide', function () {
      if (state === 'live' || state === 'connecting') endCall();
    });

    setState('idle');
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();
