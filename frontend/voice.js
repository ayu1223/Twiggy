// Automatically submitted speech is restricted to read-only tools on the server.
export function canBrowseByVoice(transcript) {
  const text = transcript
    .trim()
    .toLowerCase()
    .replace(/[.!?।]+$/, '');
  if (/\b(?:address|location|pata)\b|पता/.test(text)) return false;
  if (
    /\b(?:add|buy|order|place|confirm|cancel|remove|delete|replace|clear|cut|change|checkout|yes|haan|hata|karo)\b|ऑर्डर|हटा|कट|करो|जोड़|रद्द|हाँ|हां/.test(
      text,
    )
  )
    return false;
  return (
    /^(?:pasta|pizza|(?:veg |egg |schezwan )?fried rice|(?:masala )?dosa|(?:chicken |paneer )?biryani|noodles|जीरा राइस|डोसा|बिरयानी|फ्राइड राइस)(?: under (?:₹\s*)?\d+)?$/.test(
      text,
    ) ||
    /^(?:hi|hey|hello|thanks|thank you|namaste|namaskar|good morning|good afternoon|good evening|हाय|हेलो|हैलो|नमस्ते|नमस्कार|धन्यवाद|शुक्रिया|कुछ तीखा|कुछ स्पाइसी|kuch spicy|kuch teekha|kuch tikha|something spicy|spicy food|my cart|मेरा कार्ट दिखाओ)(?:\s|,|$)/.test(
      text,
    ) ||
    /^(?:what|which|where|how much|how many|show|list|suggest|recommend|find|give me (?:a )?list|something under|i feel like|i am craving|i'm craving)\b|^(?:क्या|कौन|मुझे बताओ|सुझाव|दिखाओ)/.test(
      text,
    )
  );
}

export function spokenText(text) {
  const hindi = /[\u0900-\u097f]/.test(text);
  return text
    .replace(/Order placed\. Id [0-9a-f-]{36}, ETA/i, 'Order placed. Estimated delivery in')
    .replace(/₹\s*([\d,]+(?:\.\d+)?)/g, hindi ? '$1 रुपये' : '$1 rupees')
    .replace(/\bmin\b/g, hindi ? 'मिनट' : 'minutes')
    .replace(/(\d+) × /g, '$1 ')
    .replace(/ · /g, ', ')
    .replace(/\*\*|`/g, '');
}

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
    auto = false,
    prefix = '',
    waiting = false,
    handsFree = false,
    silence = 0;

  function conversation(enabled) {
    handsFree = enabled;
    mic.setAttribute('aria-pressed', String(enabled));
    mic.setAttribute('aria-label', enabled ? 'Stop voice conversation' : 'Start voice conversation');
    if (!enabled) delete mic.dataset.phase;
  }

  function hint() {
    if (!supported) return 'Voice needs a supported browser on HTTPS or localhost. You can still type.';
    return hindi()
      ? 'माइक दबाकर बातचीत शुरू करें। रोकने के लिए फिर दबाएँ। ब्राउज़र आवाज़ ऑनलाइन प्रोसेस कर सकता है।'
      : 'Tap the mic to talk hands-free. Tap again to stop. Your browser may process audio online.';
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
    if (recognition) $('send').disabled = false;
  }

  function cancel() {
    const wasWaiting = waiting;
    stop();
    auto = draft = waiting = false;
    if (wasWaiting) mic.disabled = true;
    silence = 0;
    conversation(false);
    status.textContent = hint();
  }

  function speak(text, next) {
    if (!synth || !window.SpeechSynthesisUtterance || document.hidden) {
      cancel();
      status.textContent = 'Audio unavailable. Read the message or edit your transcript and tap Send.';
      return;
    }
    const chunks = spokenText(text)
      .split(/\n+|(?<=[!?।])\s+|(?<=[^\d]\.)\s+/)
      .filter(Boolean);
    const lang = /[\u0900-\u097f]/.test(text) ? 'hi-IN' : 'en-IN';
    const voices = synth.getVoices?.() ?? [];
    const voice =
      voices.find(
        (v) => v.lang.replace('_', '-').toLowerCase() === lang.toLowerCase() && v.localService,
      ) ?? voices.find((v) => v.lang === lang);
    function play() {
      const line = new SpeechSynthesisUtterance(chunks.shift());
      utterance = line;
      line.lang = lang;
      if (voice) line.voice = voice;
      line.rate = 0.95;
      mic.dataset.phase = 'speaking';
      line.onend = () => {
        if (utterance !== line) return;
        utterance = null;
        clearTimeout(timer);
        if (chunks.length && !document.hidden) return play();
        if (!next || document.hidden) return cancel();
        // Let speaker audio drain before opening a new recognizer on mobile.
        timer = setTimeout(() => {
          if (handsFree && !document.hidden) next();
        }, 350);
      };
      line.onerror = () => {
        if (utterance !== line) return;
        cancel();
        status.textContent = 'Audio unavailable. Review the text and tap Send if needed.';
      };
      timer = setTimeout(line.onerror, Math.max(15000, line.text.length * 180));
      try {
        synth.speak(line);
      } catch {
        line.onerror();
      }
    }
    play();
  }

  function listen(review = false) {
    stop();
    const recognition = new Recognition();
    active = recognition;
    recognition.lang = language.value;
    recognition.continuous = false;
    recognition.interimResults = true;
    recognition.maxAlternatives = 3;
    $('send').disabled = !review;
    mic.dataset.phase = 'listening';
    status.textContent = review
      ? hindi()
        ? 'भेजो, दोबारा या रद्द बोलें।'
        : 'Listening for “send”, “retry” or “cancel”.'
      : hindi()
        ? 'सुन रही हूँ…'
        : 'Listening… Say “stop listening” or tap the square to finish.';
    let transcript = '',
      uncertain = false;
    function fail(message) {
      if (active !== recognition) return;
      cancel();
      status.textContent = message;
    }
    function pause() {
      stop();
      if (++silence > 2) {
        cancel();
        status.textContent = 'Voice paused after silence. Tap the mic to resume.';
        return;
      }
      status.textContent = hindi() ? 'फिर से सुन रही हूँ…' : 'Still here. Listening again…';
      timer = setTimeout(() => listen(review), 500);
    }
    recognition.onerror = ({ error }) => {
      if (active !== recognition) return;
      if (error === 'no-speech') return pause();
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
      // Some browsers report zero when confidence is unavailable.
      uncertain = parts.some((part) => {
        const best = part[0],
          second = part[1];
        return (
          best.confidence > 0 &&
          (best.confidence < 0.7 ||
            (second?.confidence > 0 &&
              best.confidence - second.confidence < 0.08 &&
              best.transcript.trim().toLowerCase() !== second.transcript.trim().toLowerCase()))
        );
      });
      transcript = parts.every((part) => part.isFinal) ? value : '';
    };
    // Wait for the microphone to close before speaking to avoid recording the readback.
    recognition.onend = () => {
      if (active !== recognition) return;
      active = null;
      $('send').disabled = false;
      stop();
      if (/^(?:stop listening|stop voice|stop|सुनना बंद करो|बस)[.!?।]*$/i.test(transcript))
        return cancel();
      if (!transcript) return pause();
      silence = 0;
      if (review) {
        const command = transcript
          .toLowerCase()
          .replace(/[.!?।]+$/, '')
          .trim();
        if (!uncertain && /^(send|send it|bhejo|भेजो|भेज दो)$/.test(command))
          return $('f').requestSubmit();
        if (/^(retry|try again|dobara|दोबारा|फिर से)$/.test(command)) {
          input.value = prefix;
          draft = false;
          return listen();
        }
        if (/^(cancel|रद्द|कैंसल)$/.test(command)) {
          input.value = prefix;
          return cancel();
        }
        cancel();
        status.textContent = 'Nothing sent. Edit your message, tap Send or record again.';
        return;
      }
      input.value = [prefix, transcript].filter(Boolean).join(' ');
      draft = true;
      if (!prefix && !uncertain && canBrowseByVoice(transcript)) {
        auto = true;
        return $('f').requestSubmit();
      }
      status.textContent = 'Check what I heard. Edit, tap Send or tap the mic to retry.';
      const prompt = hindi()
        ? `मैंने सुना: ${input.value}। भेजने के लिए भेजो बोलें, या दोबारा या रद्द बोलें।`
        : `I heard: ${input.value}. Say send, retry, or cancel.`;
      speak(prompt, () => listen(true));
    };
    timer = setTimeout(() => fail('Microphone stopped. Nothing sent. Tap the mic to retry.'), 30000);
    try {
      recognition.start();
    } catch {
      fail('The microphone is unavailable. Try again or type instead.');
    }
  }

  mic.hidden = language.hidden = !supported;
  mic.onclick = () => {
    if (handsFree) return cancel();
    if (mic.disabled) return;
    conversation(true);
    prefix = input.value.trim();
    listen();
  };
  cancel();
  input.addEventListener('input', cancel);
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
      const readOnly = auto;
      draft = auto = false;
      mic.disabled = !waiting;
      if (handsFree && !waiting) conversation(false);
      if (waiting) mic.dataset.phase = 'thinking';
      status.textContent = handsFree ? 'Voice on. Tap the square to stop.' : hint();
      return { spoken: waiting, readOnly };
    },
    reply(text, resume = true) {
      if (!waiting) return;
      waiting = false;
      status.textContent = hindi() ? 'जीनी बोल रही है…' : 'Genie is speaking… Tap the square to stop.';
      speak(
        text,
        handsFree && resume
          ? () => {
              // Only reopen after speech synthesis has finished and the input is idle.
              if (!handsFree || input.value || document.hidden) return cancel();
              prefix = '';
              listen();
            }
          : undefined,
      );
    },
  };
}
