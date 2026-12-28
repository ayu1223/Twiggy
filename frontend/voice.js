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
    /^(?:hi|hey|hello|thanks|thank you|namaste|namaskar|good morning|good afternoon|good evening|हाय|हेलो|हैलो|नमस्ते|नमस्कार|धन्यवाद|शुक्रिया|कुछ तीखा|कुछ स्पाइसी|kuch spicy|kuch teekha|kuch tikha|something spicy|spicy food|my cart|मेरा कार्ट दिखाओ)(?:\s|,|$)/.test(
      text,
    ) ||
    /^(?:what|which|where|how much|how many|show|list|suggest|recommend|find|give me (?:a )?list|something under|i feel like|i am craving|i'm craving)\b|^(?:क्या|कौन|मुझे बताओ|सुझाव|दिखाओ)/.test(
      text,
    )
  );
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
    handsFree = false;

  function conversation(enabled) {
    handsFree = enabled;
    $('handsFree').setAttribute('aria-pressed', String(enabled));
    $('handsFree').textContent = enabled ? 'Hands-free on' : 'Hands-free';
  }

  function hint() {
    if (!supported) return 'Voice needs a supported browser on HTTPS or localhost. You can still type.';
    return hindi()
      ? 'माइक दबाकर बोलें। सवाल सीधे भेजे जाते हैं। ब्राउज़र आवाज़ ऑनलाइन प्रोसेस कर सकता है।'
      : 'Tap the mic. Greetings and questions send directly. Your browser may process audio online.';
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
    auto = draft = waiting = false;
    conversation(false);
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
      conversation(false);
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
    input.readOnly = false;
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
    let transcript = '',
      uncertain = false;
    function fail(message) {
      if (active !== recognition) return;
      stop();
      conversation(false);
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
      // Some browsers report zero when confidence is unavailable.
      uncertain = parts.some((part) => part[0].confidence > 0 && part[0].confidence < 0.7);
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
      if (review) {
        const command = transcript.toLowerCase().replace(/[.!?।]+$/, '');
        if (!uncertain && /^(send|send it|bhejo|भेजो|भेज दो)$/.test(command))
          return $('f').requestSubmit();
        if (/^(retry|try again|dobara|दोबारा|फिर से)$/.test(command)) return listen();
        if (/^(cancel|रद्द|कैंसल)$/.test(command)) {
          input.value = prefix;
          return cancel();
        }
        conversation(false);
        status.textContent = 'Nothing sent. Edit your message, tap Send or record again.';
        return;
      }
      if (!transcript) {
        conversation(false);
        status.textContent = 'I didn’t catch that. Tap the mic to try again.';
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
  $('handsFree').hidden = !supported || !synth || !window.SpeechSynthesisUtterance;
  $('handsFree').onclick = () => {
    if (handsFree) return cancel();
    if (mic.disabled) return;
    conversation(true);
    if (!draft) prefix = input.value.trim();
    listen();
  };
  status.textContent = hint();
  mic.onclick = () => {
    if (active) {
      if ($('send').disabled) active.stop();
      else listen();
      return;
    }
    if (!draft) prefix = input.value.trim();
    listen();
  };
  input.addEventListener('input', () => {
    cancel();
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
      const readOnly = auto;
      draft = auto = false;
      mic.disabled = true;
      if (handsFree && !waiting) conversation(false);
      $('quiet').hidden = !waiting;
      status.textContent = handsFree ? 'Hands-free on. Say “stop listening” to finish.' : hint();
      return { spoken: waiting, readOnly };
    },
    reply(text) {
      if (!waiting) return;
      waiting = false;
      speak(
        text,
        handsFree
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
