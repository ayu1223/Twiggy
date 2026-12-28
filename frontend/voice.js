export function setupVoice($) {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  const synth = window.speechSynthesis;
  const mic = $('mic'),
    language = $('voiceLang'),
    status = $('voiceStatus'),
    input = $('msg');
  const supported = window.isSecureContext && !!Recognition;
  const hindi = () => language.value === 'hi-IN';
  let active,
    utterance,
    timer,
    draft = false,
    prefix = '',
    waiting = false;

  function hint() {
    if (!supported) return 'Voice needs a supported browser on HTTPS or localhost. You can still type.';
    return hindi()
      ? 'माइक दबाकर बोलें। आपका ब्राउज़र आवाज़ प्रोसेस करता है।'
      : 'Tap the mic to speak. Your browser may process audio online.';
  }

  function stop() {
    clearTimeout(timer);
    const recognition = active;
    active = null;
    recognition?.abort();
    if (utterance) {
      utterance = null;
      synth.cancel();
    }
    mic.setAttribute('aria-pressed', 'false');
    input.readOnly = false;
    $('quiet').hidden = true;
    if (recognition) $('send').disabled = false;
  }

  function cancel() {
    stop();
    draft = waiting = false;
    status.textContent = hint();
  }

  function speak(text, next) {
    if (!synth || !window.SpeechSynthesisUtterance || document.hidden) return;
    const line = new SpeechSynthesisUtterance(
      text.replace(/₹(\d+)/g, '$1 rupees').replace(/\bmin\b/g, 'minutes'),
    );
    utterance = line;
    line.lang = /[\u0900-\u097f]/.test(text) ? 'hi-IN' : 'en-IN';
    line.rate = 0.95;
    $('quiet').hidden = false;
    line.onend = () => {
      if (utterance !== line) return;
      utterance = null;
      $('quiet').hidden = true;
      if (next && !document.hidden) next();
    };
    line.onerror = () => {
      if (utterance !== line) return;
      stop();
      status.textContent = 'Audio unavailable. Review the text and tap Send if needed.';
    };
    synth.speak(line);
  }

  function listen(review = false) {
    stop();
    const recognition = new Recognition();
    active = recognition;
    recognition.lang = language.value;
    recognition.continuous = false;
    recognition.interimResults = true;
    input.readOnly = !review;
    $('send').disabled = !review;
    mic.setAttribute('aria-pressed', 'true');
    $('quiet').hidden = false;
    status.textContent = review
      ? hindi()
        ? 'भेजो, दोबारा या रद्द बोलें।'
        : 'Listening for “send”, “retry” or “cancel”.'
      : hindi()
        ? 'सुन रही हूँ…'
        : 'Listening… Speak now.';
    let transcript = '';
    function fail(message) {
      if (active !== recognition) return;
      stop();
      status.textContent = message;
    }
    recognition.onerror = ({ error }) => {
      const errors = {
        'not-allowed': 'Allow microphone access in your browser, then try again.',
        'service-not-allowed': 'Voice recognition is blocked in this browser. You can type instead.',
        'audio-capture': 'No microphone found. Check your microphone settings.',
        network: 'Voice connection failed. Try again or type your request.',
      };
      fail(
        errors[error] ||
          (review
            ? 'Nothing sent. Review your message and tap Send.'
            : 'I didn’t catch that. Tap the mic to try again.'),
      );
    };
    recognition.onresult = ({ results }) => {
      if (active !== recognition) return;
      const parts = Array.from(results);
      const value = parts
        .map((part) => part[0].transcript.trim())
        .join(' ')
        .trim();
      if (!review) status.textContent = value;
      transcript = parts.every((part) => part.isFinal) ? value : '';
    };
    // Wait for the microphone to close before speaking to avoid recording the readback.
    recognition.onend = () => {
      if (active !== recognition) return;
      active = null;
      $('send').disabled = false;
      stop();
      if (review) {
        const command = transcript.toLowerCase().replace(/[.!?।]+$/, '');
        if (/^(send|send it|bhejo|भेजो|भेज दो)$/.test(command)) return $('f').requestSubmit();
        if (/^(retry|try again|dobara|दोबारा|फिर से)$/.test(command)) return listen();
        if (/^(cancel|रद्द|कैंसल)$/.test(command)) {
          input.value = prefix;
          return cancel();
        }
        status.textContent = 'Nothing sent. Edit your message, tap Send or record again.';
        return;
      }
      if (!transcript) {
        status.textContent = 'I didn’t catch that. Tap the mic to try again.';
        return;
      }
      input.value = [prefix, transcript].filter(Boolean).join(' ');
      draft = true;
      status.textContent = 'Check what I heard. Edit, tap Send or tap the mic to retry.';
      const prompt = hindi()
        ? `मैंने सुना: ${input.value}। भेजने के लिए भेजो बोलें, या दोबारा या रद्द बोलें।`
        : `I heard: ${input.value}. Say send, retry, or cancel.`;
      speak(prompt, () => listen(true));
    };
    timer = setTimeout(
      () => fail('Microphone stopped. Nothing sent. Tap the mic to retry.'),
      review ? 10000 : 30000,
    );
    try {
      recognition.start();
    } catch {
      fail('The microphone is unavailable. Try again or type instead.');
    }
  }

  mic.hidden = language.hidden = !supported;
  status.textContent = hint();
  mic.onclick = () => {
    if (active) {
      if (input.readOnly) active.stop();
      else listen();
      return;
    }
    if (!draft) prefix = input.value.trim();
    listen();
  };
  input.addEventListener('input', () => {
    if (!waiting) cancel();
  });
  $('quiet').onclick = cancel;
  language.onchange = cancel;
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) cancel();
  });
  window.addEventListener('pagehide', cancel);
  return {
    cancel,
    submit() {
      stop();
      waiting = draft;
      draft = false;
      mic.disabled = true;
      status.textContent = hint();
      return waiting;
    },
    reply(text) {
      if (!waiting) return;
      waiting = false;
      speak(text);
    },
  };
}
