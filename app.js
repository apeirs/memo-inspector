import { inspect, encodeText, toHex, MEMO_LEN } from './memo.js';

const $ = (id) => document.getElementById(id);

function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid);
  return el;
}

function copyBtn(getText) {
  const b = h('button', { type: 'button', class: 'btn' }, 'Copy');
  b.addEventListener('click', async () => {
    try {
      await navigator.clipboard.writeText(getText());
      b.textContent = 'Copied';
      b.classList.add('done');
    } catch {
      b.textContent = 'Select and copy';
    }
    setTimeout(() => { b.textContent = 'Copy'; b.classList.remove('done'); }, 1400);
  });
  return b;
}

function block(title, content, ...actions) {
  return h('div', { class: 'block' }, h('div', { class: 'block-head' }, h('span', {}, title), h('div', {}, ...actions)), content);
}

// Hex dump as DOM, optionally marking one byte.
function dump(bytes, mark = -1) {
  const pre = h('pre', { class: 'box mono' });
  for (let i = 0; i < bytes.length; i += 16) {
    const row = bytes.subarray(i, i + 16);
    pre.append(i.toString(16).padStart(4, '0') + '  ');
    row.forEach((b, j) => {
      const s = b.toString(16).padStart(2, '0');
      pre.append(j ? ' ' : '', i + j === mark ? h('mark', {}, s) : s);
    });
    pre.append(' '.repeat(47 - (row.length * 3 - 1)) + '  ' +
      Array.from(row, (b) => (b >= 0x20 && b < 0x7f ? String.fromCharCode(b) : '.')).join('') +
      (i + 16 < bytes.length ? '\n' : ''));
  }
  return pre;
}

const hex = (b) => '0x' + b.toString(16).toUpperCase().padStart(2, '0');
const FORMAT_NAMES = { hex: 'hex', base64: 'base64', base64url: 'base64url', zip321: 'ZIP 321 base64url' };

// ---------- inspect ----------

function renderInspect() {
  const out = $('out');
  const value = $('in').value;
  out.replaceChildren();
  $('detected').textContent = '';
  if (!value.trim()) return;
  let r;
  try {
    r = inspect(value, $('fmt').value);
  } catch (e) {
    out.append(h('div', { class: 'result k-error' }, h('h2', {}, 'Cannot read this memo'), h('p', {}, e.message)));
    return;
  }
  if ($('fmt').value === 'auto') $('detected').textContent = `Read as ${FORMAT_NAMES[r.format]}`;

  out.append(h('div', { class: `result k-${r.kind}` },
    h('h2', {}, r.label),
    r.message && h('p', {}, r.message),
    h('div', { class: 'meta' },
      h('span', {}, `First byte ${hex(r.firstByte)}`),
      h('span', {}, `${r.inputLength} byte${r.inputLength === 1 ? '' : 's'} given`),
      h('span', {}, `${r.significantLength} of ${MEMO_LEN} bytes before zero padding`))));

  if (r.kind === 'text') {
    out.append(block('Text', h('pre', { class: 'box wrap-text' }, r.text || '(empty)'), copyBtn(() => r.text)));
  } else if (r.kind === 'invalid-utf8') {
    const used = r.memo.subarray(0, r.significantLength);
    const lossy = new TextDecoder().decode(used);
    out.append(block('Shown with replacement characters (what older wallets display)', h('pre', { class: 'box wrap-text' }, lossy)));
    out.append(block(`Bytes (byte ${r.error.offset} marked)`, dump(used, r.error.offset)));
  } else if (r.kind === 'arbitrary') {
    out.append(block('Data after the 0xFF byte (trailing zeros hidden)', dump(r.payload.subarray(0, Math.max(16, trimmed(r.payload)))),
      copyBtn(() => toHex(r.payload))));
  }
  if (r.kind !== 'arbitrary' && r.kind !== 'invalid-utf8' && r.kind !== 'empty') {
    out.append(block('Bytes before padding', dump(r.memo.subarray(0, Math.max(1, r.significantLength)))));
  }
  out.append(h('details', {}, h('summary', {}, 'All 512 bytes (hex)'),
    block('', h('pre', { class: 'box mono break' }, toHex(r.memo)), copyBtn(() => toHex(r.memo)))));
  if (r.notes.length) out.append(h('ul', { class: 'notes' }, r.notes.map((n) => h('li', {}, n))));
}

function trimmed(bytes) {
  let e = bytes.length;
  while (e > 0 && bytes[e - 1] === 0) e--;
  return Math.ceil(e / 16) * 16;
}

const EXAMPLES = {
  zip321: () => ['zcash:ztestsapling10yy2ex5dcqkclhc7z7yrnjq2z6feyjad56ptwlfgmy77dmaqqrl9gyhprdx59qgmsnyfska2kez?amount=1&memo=VGhpcyBpcyBhIHNpbXBsZSBtZW1vLg&message=Thank%20you%20for%20your%20purchase', 'auto'],
  unicode: () => [encodeText('Привет! Оплата заказа №42 ✨ 谢谢').hex, 'auto'],
  empty: () => ['f6' + '00'.repeat(511), 'auto'],
  arbitrary: () => ['ff' + Array.from({ length: 40 }, (_, i) => ((i * 37 + 11) & 0xff).toString(16).padStart(2, '0')).join('') + '00'.repeat(471), 'auto'],
  future: () => ['f7' + '01' + '00'.repeat(510), 'auto'],
  invalid: () => [toHex(new TextEncoder().encode('Caf')) + 'e9' + toHex(new TextEncoder().encode(' au lait, 2 ZEC')) + '00'.repeat(493), 'auto'],
};

// ---------- encode ----------

function renderEncode() {
  const text = $('txt').value;
  const r = encodeText(text);
  const pct = Math.min(100, (r.byteLength / MEMO_LEN) * 100);
  $('bar').style.width = pct + '%';
  $('bar').className = r.byteLength > MEMO_LEN ? 'over' : r.byteLength > MEMO_LEN * 0.9 ? 'near' : '';
  $('count').textContent = `${r.byteLength} / ${MEMO_LEN} bytes`;
  $('count').className = 'count' + (r.byteLength > MEMO_LEN ? ' over' : '');
  $('chars').textContent = text
    ? `${r.graphemes} character${r.graphemes === 1 ? '' : 's'}` + (r.codePoints !== r.graphemes ? ` (${r.codePoints} code points)` : '') +
      (r.byteLength <= MEMO_LEN ? ` · ${r.remaining} bytes left` : '')
    : '';

  const enc = $('enc');
  enc.replaceChildren();
  if (r.multibyte.length) {
    const shown = r.multibyte.slice(0, 24);
    enc.append(h('div', { class: 'costs', title: 'Characters that take more than one byte in UTF-8' },
      shown.map((c) => h('span', { class: 'cost' }, h('b', {}, c.char), ` ×${c.count} · ${c.bytes} B`)),
      r.multibyte.length > shown.length && h('span', { class: 'cost muted' }, `+${r.multibyte.length - shown.length} more`)));
  }
  if (r.kind === 'too-long') {
    enc.append(h('div', { class: 'result k-error' }, h('h2', {}, r.error),
      h('p', {}, `The first ${r.fits.graphemes} characters fit (${r.fits.bytes} bytes); wallets refuse a longer memo.`),
      h('div', { class: 'row' }, h('button', { type: 'button', class: 'btn', onclick: () => { $('txt').value = r.fits.text; renderEncode(); } }, 'Cut to fit'))));
  } else if (text) {
    enc.append(block('ZIP 321 memo= value (base64url)', h('pre', { class: 'box mono break' }, r.base64url), copyBtn(() => r.base64url)));
    enc.append(block('512-byte memo (hex)', h('pre', { class: 'box mono break' }, r.hex), copyBtn(() => r.hex),
      ' ', h('button', { type: 'button', class: 'btn', onclick: () => { $('in').value = r.hex; $('fmt').value = 'auto'; select('inspect'); } }, 'Inspect')));
  }
  if (r.notes.length) enc.append(h('ul', { class: 'notes' }, r.notes.map((n) => h('li', {}, n))));
}

// ---------- wiring ----------

function select(tab) {
  for (const t of ['inspect', 'encode']) {
    $('tab-' + t).setAttribute('aria-selected', String(t === tab));
    $('panel-' + t).hidden = t !== tab;
  }
  if (tab === 'inspect') renderInspect(); else renderEncode();
}

$('tab-inspect').addEventListener('click', () => select('inspect'));
$('tab-encode').addEventListener('click', () => select('encode'));
$('in').addEventListener('input', renderInspect);
$('fmt').addEventListener('change', renderInspect);
$('txt').addEventListener('input', renderEncode);
document.querySelectorAll('[data-ex]').forEach((b) => b.addEventListener('click', () => {
  const [v, f] = EXAMPLES[b.dataset.ex]();
  $('in').value = v;
  $('fmt').value = f;
  renderInspect();
}));
$('theme').addEventListener('click', () => {
  const dark = document.documentElement.classList.toggle('dark');
  try { localStorage.setItem('memo-theme', dark ? 'dark' : 'light'); } catch {}
});

renderEncode();
