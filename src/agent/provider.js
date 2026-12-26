// Only prefixes of these complete, non-transactional responses may leave the
// process before the model finishes. A later chunk can change a sentence's meaning.
export const clarifications = [
  'What would you like to eat?',
  'What are you in the mood for?',
  'Which dish would you like?',
  'How many would you like?',
  'What would you like to order?',
  'Which cuisine do you prefer?',
  'Do you have a budget in mind?',
  'Hello! What would you like to eat?',
  'How can I help you?',
  'I could not find a safe match.',
  'Aap kya khana chahenge?',
  'आप क्या खाना चाहेंगे?',
];

async function streamResponse(body, publish) {
  let buffer = '',
    content = '',
    usage,
    finished = false;
  const calls = [];
  const decoder = new TextDecoder();
  stream: for await (const bytes of body) {
    buffer += decoder.decode(bytes, { stream: true });
    const lines = buffer.split(/\r?\n/);
    buffer = lines.pop();
    for (const line of lines) {
      if (!line.startsWith('data:')) continue;
      const payload = line.slice(5).trim();
      if (payload === '[DONE]') {
        finished = true;
        break stream;
      }
      const event = JSON.parse(payload);
      if (event.error) throw new Error('Provider stream failed');
      usage = event.usage ?? usage;
      const choice = event.choices?.[0];
      if (!choice) continue;
      if (choice.finish_reason === 'length' || choice.finish_reason === 'content_filter')
        throw new Error('Incomplete response');
      if (choice.finish_reason) finished = true;
      const delta = choice.delta ?? {};
      for (const part of delta.tool_calls ?? []) {
        const index = part.index ?? 0;
        if (!Number.isInteger(index) || index < 0 || index >= 32) throw new Error('Invalid tool index');
        const call = (calls[index] ??= { type: 'function', function: { name: '', arguments: '' } });
        if (part.id) call.id = part.id;
        // Gemini requires its opaque tool-call metadata on subsequent turns.
        if (part.extra_content) call.extra_content = part.extra_content;
        call.function.name += part.function?.name ?? '';
        call.function.arguments += part.function?.arguments ?? '';
      }
      if (delta.content) {
        content += delta.content;
        if (!calls.length && clarifications.some((text) => text.startsWith(content)))
          await publish(delta.content);
      }
    }
  }
  if (!finished) throw new Error('Interrupted response');
  return {
    usage,
    choices: [{ message: { role: 'assistant', content, ...(calls.length && { tool_calls: calls }) } }],
  };
}

export function provider(emit, signal) {
  const {
    LLM_API_KEY,
    LLM_MODEL,
    LLM_FALLBACK_MODEL,
    LLM_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai',
  } = process.env;
  const models = [...new Set([LLM_MODEL, LLM_FALLBACK_MODEL].filter(Boolean))];
  const plain = new Set();
  return async (messages, tools) => {
    if (!LLM_API_KEY || !models.length) throw new Error('Set LLM_API_KEY and LLM_MODEL');
    let visible = false;
    for (let round = 0; round < 2; round++) {
      if (round) await new Promise((resolve) => setTimeout(resolve, 200));
      for (const model of [...models]) {
        const stream = !plain.has(model);
        try {
          const response = await fetch(`${LLM_BASE_URL.replace(/\/$/, '')}/chat/completions`, {
            method: 'POST',
            signal: AbortSignal.any([signal, AbortSignal.timeout(10000)]),
            headers: { authorization: `Bearer ${LLM_API_KEY}`, 'content-type': 'application/json' },
            body: JSON.stringify({
              model,
              messages,
              tools,
              ...(stream && { stream, stream_options: { include_usage: true } }),
            }),
          });
          if (!response.ok) {
            console.warn(
              JSON.stringify({ event: 'provider_http', model, status: response.status, stream }),
            );
            await response.body?.cancel();
            if (stream && [400, 415, 422, 501].includes(response.status)) plain.add(model);
            else if (![408, 409, 429].includes(response.status) && response.status < 500)
              models.splice(models.indexOf(model), 1);
            continue;
          }
          const data = response.headers?.get?.('content-type')?.includes('text/event-stream')
            ? await streamResponse(response.body, (text) => {
                visible = true;
                return emit({ type: 'delta', text });
              })
            : await response.json();
          const choice = data.choices?.[0],
            m = choice?.message;
          if (
            !m ||
            ['length', 'content_filter'].includes(choice.finish_reason) ||
            (!m.tool_calls?.length && !(typeof m.content === 'string' && m.content.trim())) ||
            (m.tool_calls &&
              (!Array.isArray(m.tool_calls) ||
                Array.from(m.tool_calls).some((t) => !t?.function?.name || !t.id)))
          )
            throw new Error('Invalid response');
          models.splice(models.indexOf(model), 1);
          models.unshift(model);
          return { ...data, model };
        } catch (error) {
          if (visible || signal.aborted) throw error;
          plain.add(model);
        }
      }
      if (!models.length) break;
    }
    throw new Error('The food assistant is temporarily unavailable. Please try again.');
  };
}
