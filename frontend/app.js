import { setupVoice } from './voice.js';

const apiOrigin = document.querySelector('meta[name="api-origin"]').content.trim().replace(/\/$/, '');
const $ = (id) => document.getElementById(id);
const voice = setupVoice($);
const money = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
});
let token = sessionStorage.getItem('token');
let session = new AbortController();
let profile;
let hasCart = false;
let mode = 'login';
let polling, reconnect, refreshTask;
let live = false;
let orderVersion = 0;
const snapshots = new Map();

function node(tag, text, className) {
  const el = document.createElement(tag);
  el.textContent = text;
  if (className) el.className = className;
  return el;
}

function notice(message, error = false) {
  $('notice').classList.toggle('error', error);
  $('notice').textContent = message;
}

function reason(error) {
  if (error.name === 'TimeoutError') return 'The request timed out. Please try again.';
  if (error instanceof TypeError) return 'Could not connect. Check your connection and try again.';
  if (error instanceof SyntaxError) return 'Unexpected server response. Please try again.';
  return error.message;
}

async function request(path, body, streamSignal) {
  const current = session.signal;
  const signal = AbortSignal.any([current, streamSignal ?? AbortSignal.timeout(15000)]);
  const headers = {};
  if (token) headers.Authorization = `Bearer ${token}`;
  if (body) headers['Content-Type'] = 'application/json';
  if (streamSignal) headers.Accept = 'text/event-stream';
  const response = await fetch(`${apiOrigin}/api/${path}`, {
    method: body ? 'POST' : 'GET',
    headers,
    signal,
    body: JSON.stringify(body),
  });
  current.throwIfAborted();
  if (!response.ok) {
    if (response.status === 401 && token) {
      reset('Your session expired. Please log in again.');
      current.throwIfAborted();
    }
    const data = await response.json().catch(() => null);
    throw Error(data?.error || `Request failed (${response.status}). Please try again.`);
  }
  if (streamSignal) return response;
  if (response.status === 204 || path === 'logout') return;
  const data = await response.json();
  current.throwIfAborted();
  return data;
}

// Decode complete SSE records, including split UTF-8 characters and CRLF boundaries.
async function events(response, receive, progress) {
  const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      progress?.();
      buffer += value ?? '';
      const records = buffer.split(/\r?\n\r?\n/);
      buffer = done ? '' : records.pop();
      for (const record of records) {
        const data = record
          .split(/\r?\n/)
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (data && receive(JSON.parse(data))) return;
      }
      if (done) return;
    }
  } finally {
    await reader.cancel().catch(() => {});
  }
}

function hidePassword() {
  $('password').type = 'password';
  $('show').textContent = 'Show';
  $('show').setAttribute('aria-label', 'Show password');
}

$('show').onclick = () => {
  if ($('password').type === 'text') return hidePassword();
  $('password').type = 'text';
  $('show').textContent = 'Hide';
  $('show').setAttribute('aria-label', 'Hide password');
};

function setProfile(saved) {
  profile = saved;
  $('deliveryCity').textContent = `Delivering in ${profile.city}`;
}

function checkCity() {
  const changing = mode === 'profile' && $('city').value !== profile?.city;
  $('cityChange').hidden = !changing || !hasCart;
  $('clearCart').required = !$('cityChange').hidden;
  $('clearCart').checked = false;
}
$('city').onchange = checkCity;

function account(next) {
  voice.cancel();
  mode = next;
  const editing = mode === 'profile';
  const signingUp = mode === 'signup';
  $('account').hidden = false;
  $('credentials').disabled = $('credentials').hidden = editing;
  $('prof').disabled = $('prof').hidden = mode === 'login';
  $('minimum').hidden = !signingUp;
  if (signingUp) $('password').setAttribute('aria-describedby', 'minimum');
  else $('password').removeAttribute('aria-describedby');
  $('password').minLength = signingUp ? 8 : 1;
  $('password').autocomplete = signingUp ? 'new-password' : 'current-password';
  $('password').value = '';
  hidePassword();
  $('title').textContent = editing
    ? 'Your preferences'
    : signingUp
      ? 'Create your account'
      : 'Welcome back!';
  $('intro').textContent = editing
    ? 'Choose your delivery city and check your address. Restaurants and ETAs depend on the city.'
    : signingUp
      ? 'Tell Genie about your tastes and where to deliver.'
      : 'Log in to start chatting with Genie.';
  $('submit').textContent = editing ? 'Save preferences' : signingUp ? 'Create account' : 'Log in';
  $('switch').textContent = editing
    ? 'Cancel'
    : signingUp
      ? 'Already registered? Log in'
      : 'New here? Create account';
  $('accountError').textContent = '';
  if (editing) {
    for (const key of ['diet', 'city', 'budget', 'address', 'allergens']) {
      const value = profile[key];
      $(key).value = Array.isArray(value) ? value.join(', ') : (value ?? '');
    }
    $('edit').setAttribute('aria-expanded', 'true');
  }
  checkCity();
  $('title').focus();
}

function closeProfile() {
  $('account').hidden = true;
  $('edit').setAttribute('aria-expanded', 'false');
  $('edit').focus();
}

$('switch').onclick = () => {
  notice('');
  if (token) closeProfile();
  else account(mode === 'login' ? 'signup' : 'login');
};
$('edit').onclick = () => {
  notice('');
  if ($('account').hidden) account('profile');
  else closeProfile();
};

function reset(message = '') {
  session.abort();
  session = new AbortController();
  clearInterval(polling);
  clearTimeout(reconnect);
  live = false;
  snapshots.clear();
  $('connection').classList.remove('live');
  refreshTask = profile = token = null;
  hasCart = false;
  sessionStorage.removeItem('token');
  $('account').reset();
  $('f').reset();
  $('log').replaceChildren($('welcome'));
  $('welcome').hidden = false;
  for (const id of ['cart', 'orders', 'cartError', 'ordersError', 'chatError', 'thinking'])
    $(id).textContent = '';
  for (const id of ['submit', 'switch', 'send', 'mic', 'refresh', 'edit', 'logout'])
    $(id).disabled = false;
  $('refresh').textContent = 'Refresh';
  $('actions').hidden = $('app').hidden = $('retry').hidden = $('edit').hidden = true;
  $('tag').hidden = $('hero').hidden = false;
  $('edit').setAttribute('aria-expanded', 'false');
  account('login');
  notice(message, Boolean(message));
}

$('logout').onclick = async () => {
  voice.cancel();
  const current = session.signal;
  $('logout').disabled = true;
  notice('Logging out…');
  let warning = '';
  try {
    await request('logout', {});
  } catch {
    warning = 'Logged out on this device. The server could not confirm logout.';
  }
  if (!current.aborted) reset(warning);
};

async function enter() {
  const current = session.signal;
  $('tag').hidden = $('hero').hidden = $('account').hidden = $('retry').hidden = true;
  $('actions').hidden = false;
  notice('Loading your preferences…');
  try {
    setProfile(await request('profile'));
    notice('');
    $('app').hidden = $('edit').hidden = false;
    $('assistant').focus();
    $('cart').textContent = 'Loading cart…';
    $('orders').textContent = 'Loading orders…';
    connectOrders();
    refresh();
    polling = setInterval(() => {
      if (!live && !document.hidden) refresh();
    }, 5000);
  } catch (error) {
    if (current.aborted) return;
    notice(reason(error), true);
    $('retry').hidden = false;
    $('retry').focus();
  }
}
$('retry').onclick = enter;

$('account').onsubmit = async (event) => {
  event.preventDefault();
  if ($('submit').disabled) return;
  const current = session.signal;
  const label = $('submit').textContent;
  const data = {};
  if (mode !== 'profile') {
    data.email = $('email').value.trim();
    data.password = $('password').value;
  }
  if (mode !== 'login') {
    data.diet = $('diet').value;
    data.city = $('city').value;
    if (mode === 'profile' && data.city !== profile.city && $('clearCart').checked)
      data.clear_cart = true;
    data.budget = Number($('budget').value);
    data.address = $('address').value.trim();
    data.allergens = $('allergens')
      .value.split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (!data.address) {
      $('accountError').textContent = 'Enter a delivery address.';
      $('address').focus();
      return;
    }
  }
  $('accountError').textContent = '';
  $('submit').disabled = $('switch').disabled = $('edit').disabled = true;
  $('credentials').disabled = $('prof').disabled = true;
  $('submit').textContent =
    mode === 'profile' ? 'Saving…' : mode === 'signup' ? 'Creating account…' : 'Logging in…';
  try {
    const result = await request(mode, data);
    if (mode === 'profile') {
      setProfile(result);
      $('edit').disabled = false;
      closeProfile();
      notice('Preferences saved.');
      refresh(true);
    } else {
      if (!result.token) throw Error('Login could not be completed. Try again.');
      sessionStorage.setItem('token', result.token);
      token = result.token;
      $('password').value = '';
      await enter();
    }
  } catch (error) {
    if (!current.aborted) $('accountError').textContent = reason(error);
  } finally {
    if (!current.aborted) {
      $('submit').disabled = $('switch').disabled = $('edit').disabled = false;
      $('credentials').disabled = $('credentials').hidden;
      $('prof').disabled = $('prof').hidden;
      $('submit').textContent = label;
    }
  }
};

function row(name, amount, className) {
  const item = node('div', '', 'item');
  item.append(node('span', name, className), node('strong', money.format(amount)));
  return item;
}

function renderCart({ items, total }) {
  hasCart = items.length > 0;
  const rows = items.map((item) => row(`${item.quantity} × ${item.name}`, item.quantity * item.price));
  if (!rows.length) rows.push(node('p', 'Your cart is empty.'));
  rows.push(row('Total', total));
  const count = items.reduce((sum, item) => sum + Number(item.quantity), 0);
  $('cartLink').textContent = `Cart (${count})`;
  $('cart').replaceChildren(...rows);
  if (!$('account').hidden && mode === 'profile') checkCity();
}

function renderOrders({ orders }) {
  const rows = orders.map((order) => {
    const item = row(String(order.status).replaceAll('_', ' '), order.total, 'status');
    if (order.order_id) item.prepend(node('small', `Order #${order.order_id.slice(0, 8)}`));
    if (Array.isArray(order.items) && order.items.length) {
      item.append(node('small', order.items.map((i) => `${i.quantity} × ${i.name}`).join(', ')));
    }
    return item;
  });
  if (!rows.length) rows.push(node('p', 'No orders yet. Track your next delivery here.'));
  $('orders').replaceChildren(...rows);
  $('ordersError').textContent = '';
}

async function loadPanel(id, render) {
  const current = session.signal;
  const version = orderVersion;
  const stale = () => current.aborted || version !== orderVersion;
  try {
    const data = await request(id);
    if (stale()) return;
    // Avoid announcing identical snapshots on every background poll.
    const snapshot = JSON.stringify(data);
    if (snapshots.get(id) !== snapshot) {
      render(data);
      snapshots.set(id, snapshot);
    }
    $(id + 'Error').textContent = '';
  } catch {
    if (stale()) return;
    if (!$(id).childElementCount) $(id).textContent = '';
    $(id + 'Error').textContent = `Could not update ${id}. Retrying automatically.`;
  }
}

function refresh(force = false) {
  if (refreshTask) return refreshTask;
  const current = session.signal;
  const jobs = [loadPanel('cart', renderCart)];
  if (force || !live) jobs.push(loadPanel('orders', renderOrders));
  refreshTask = Promise.all(jobs).finally(() => {
    if (!current.aborted) refreshTask = null;
  });
  return refreshTask;
}

$('refresh').onclick = async () => {
  const current = session.signal;
  $('refresh').disabled = true;
  $('refresh').textContent = 'Refreshing…';
  await refreshTask;
  if (!current.aborted) await refresh(true);
  if (!current.aborted) {
    $('refresh').disabled = false;
    $('refresh').textContent = 'Refresh';
  }
};

async function connectOrders(delay = 1000) {
  const current = session.signal;
  const stream = new AbortController();
  let timer = setTimeout(() => stream.abort(), 12000);
  $('connection').textContent = 'Connecting…';
  try {
    const response = await request('orders/stream', undefined, stream.signal);
    await events(
      response,
      (data) => {
        current.throwIfAborted();
        if (data.profile) setProfile(data.profile);
        const orders = JSON.stringify({ orders: data.orders });
        if (snapshots.get('orders') !== orders) renderOrders(data);
        snapshots.set('orders', orders);
        if (data.cart) {
          const cart = JSON.stringify(data.cart);
          if (snapshots.get('cart') !== cart) renderCart(data.cart);
          snapshots.set('cart', cart);
          $('cartError').textContent = '';
        }
        orderVersion++;
        delay = 1000;
        live = true;
        $('connection').classList.add('live');
        $('connection').textContent = 'Live updates';
      },
      () => {
        clearTimeout(timer);
        timer = setTimeout(() => stream.abort(), 45000);
      },
    );
  } catch {
    // An interrupted stream and a clean EOF both require a fresh subscription.
  } finally {
    clearTimeout(timer);
    if (!current.aborted) {
      live = false;
      $('connection').classList.remove('live');
      $('connection').textContent = 'Polling every 5s · Reconnecting';
      reconnect = setTimeout(() => connectOrders(Math.min(delay * 2, 30000)), delay);
    }
  }
}

function bubble(speaker, text, className) {
  const message = node('p', '', className);
  const content = node('span', text);
  message.append(node('span', speaker, 'speaker'), content);
  $('log').append(message);
  return content;
}

$('prompts').onclick = (event) => {
  if (event.target.tagName !== 'BUTTON' || $('send').disabled) return;
  voice.cancel();
  $('msg').value = event.target.textContent;
  $('f').requestSubmit();
};

$('f').onsubmit = async (event) => {
  event.preventDefault();
  const message = $('msg').value.trim();
  if (!message || $('send').disabled) return;
  const { spoken, readOnly } = voice.submit();
  const current = session.signal;
  const log = $('log');
  $('welcome').hidden = true;
  $('chatError').textContent = $('msg').value = '';
  $('send').disabled = true;
  if (!spoken) $('msg').focus();
  $('thinking').textContent = 'Genie is thinking…';
  bubble('You', message, 'me');
  log.scrollTop = log.scrollHeight;
  let reply,
    trace,
    complete = false;
  try {
    const response = await request('chat', { message, readOnly }, AbortSignal.timeout(120000));
    await events(response, (data) => {
      current.throwIfAborted();
      const follow = log.scrollHeight - log.scrollTop - log.clientHeight < 60;
      if (data.type === 'error')
        throw Error(data.error || data.message || data.text || 'Genie could not finish this request.');
      if (data.type === 'tool' || data.type === 'result') {
        if (!trace) {
          trace = document.createElement('details');
          trace.append(node('summary', 'Tool activity'));
          log.append(trace);
        }
        const text =
          data.type === 'tool'
            ? `${data.name} ${JSON.stringify(data.args ?? {})}`
            : `${data.ok ? 'Success' : 'Failed'}: ${data.text}`;
        trace.append(node('p', text));
        if (data.type === 'tool') {
          const count = Number(trace.dataset.calls ?? 0) + 1;
          trace.dataset.calls = count;
          trace.firstElementChild.textContent = `Tool activity (${count})`;
        }
      }
      if (data.type === 'delta' || data.type === 'reply') {
        reply ??= bubble('Genie', '');
        complete = data.type === 'reply';
        if (complete) reply.textContent = data.text;
        else reply.append(data.text);
        $('thinking').textContent = complete ? '' : 'Genie is replying…';
      }
      if (follow) log.scrollTop = log.scrollHeight;
      return complete;
    });
    if (!complete) throw Error('The reply was interrupted.');
    if (spoken) voice.reply(reply.textContent);
  } catch (error) {
    if (current.aborted) return;
    $('chatError').textContent = `${reason(error)} Check your cart and orders before resending.`;
    if (spoken) voice.reply($('chatError').textContent, false);
    if (!$('msg').value) $('msg').value = message;
  } finally {
    if (!current.aborted) {
      $('thinking').textContent = '';
      $('send').disabled = false;
      $('mic').disabled = false;
      await refreshTask;
      if (!current.aborted) refresh();
    }
  }
};

if (token) enter();
