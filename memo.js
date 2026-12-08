// Zcash memo field decoder/encoder (ZIP 302, ZIP 321 memo= values).
// No dependencies; runs in browsers and Node 18+. Nothing is sent anywhere.

export const MEMO_LEN = 512;

export class MemoError extends Error {
  constructor(code, message, detail = {}) {
    super(message);
    this.code = code;
    Object.assign(this, detail);
  }
}

// ---------- hex ----------

export function toHex(bytes) {
  let s = '';
  for (const b of bytes) s += b.toString(16).padStart(2, '0');
  return s;
}

export function fromHex(str) {
  let s = str.replace(/[\s:]/g, '');
  if (/^0x/i.test(s)) s = s.slice(2);
  if (!/^[0-9a-fA-F]*$/.test(s)) {
    const i = s.search(/[^0-9a-fA-F]/);
    throw new MemoError('bad-hex', `Not hex: character "${s[i]}" at position ${i}.`);
  }
  if (s.length % 2) throw new MemoError('odd-hex', `Odd number of hex digits (${s.length}); every byte needs two.`);
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.substr(i * 2, 2), 16);
  return out;
}

// ---------- base64 / base64url (strict: canonical trailing bits) ----------

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

function alphabet(url) {
  return B64 + (url ? '-_' : '+/');
}

export function toBase64(bytes, url = true) {
  const a = alphabet(url);
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const n = (bytes[i] << 16) | ((bytes[i + 1] ?? 0) << 8) | (bytes[i + 2] ?? 0);
    const left = bytes.length - i;
    out += a[(n >> 18) & 63] + a[(n >> 12) & 63];
    if (left > 1) out += a[(n >> 6) & 63];
    if (left > 2) out += a[n & 63];
  }
  if (!url) while (out.length % 4) out += '=';
  return out;
}

// url=true follows ZIP 321 / librustzcash (BASE64_URL_SAFE_NO_PAD): no '=' padding allowed.
// url=false accepts standard base64 with or without correct padding.
export function fromBase64(str, url = true) {
  let s = str.replace(/\s/g, '');
  const name = url ? 'base64url' : 'base64';
  const pad = s.match(/=*$/)[0].length;
  if (pad) {
    if (url) throw new MemoError('padding', 'ZIP 321 memo values are base64url without "=" padding; remove the trailing "=".');
    if (pad > 2 || s.length % 4) throw new MemoError('padding', `Wrong "=" padding for base64 (length ${s.length}).`);
    s = s.slice(0, -pad);
  }
  const a = alphabet(url);
  for (let i = 0; i < s.length; i++) {
    if (a.indexOf(s[i]) < 0) {
      const hint = url && '+/'.includes(s[i]) ? ' (that is standard base64; pick "Base64")'
        : !url && '-_'.includes(s[i]) ? ' (that is base64url; pick "Base64url")' : '';
      throw new MemoError('bad-base64', `Not ${name}: character "${s[i]}" at position ${i}${hint}.`);
    }
  }
  if (s.length % 4 === 1) throw new MemoError('bad-length', `Invalid ${name} length ${s.length}: one character too many or too few.`);
  const out = new Uint8Array(Math.floor((s.length * 3) / 4));
  let bits = 0, acc = 0, j = 0;
  for (const c of s) {
    acc = (acc << 6) | a.indexOf(c);
    bits += 6;
    if (bits >= 8) {
      bits -= 8;
      out[j++] = (acc >> bits) & 0xff;
    }
  }
  if (acc & ((1 << bits) - 1)) {
    throw new MemoError('non-canonical', `Non-canonical ${name}: the last character has non-zero unused bits, so the value was probably cut or altered.`);
  }
  return out;
}

// ---------- UTF-8 validation with error offset (RFC 3629, same rules as Rust str::from_utf8) ----------

export function utf8Error(bytes) {
  let i = 0;
  const n = bytes.length;
  while (i < n) {
    const b = bytes[i];
    if (b < 0x80) { i++; continue; }
    let need, min, max = 0xbf;
    if (b >= 0xc2 && b <= 0xdf) { need = 1; min = 0x80; }
    else if (b === 0xe0) { need = 2; min = 0xa0; }
    else if (b >= 0xe1 && b <= 0xef) { need = 2; min = 0x80; if (b === 0xed) max = 0x9f; }
    else if (b === 0xf0) { need = 3; min = 0x90; }
    else if (b >= 0xf1 && b <= 0xf3) { need = 3; min = 0x80; }
    else if (b === 0xf4) { need = 3; min = 0x80; max = 0x8f; }
    else {
      const reason = b >= 0x80 && b <= 0xbf ? 'unexpected continuation byte'
        : b === 0xc0 || b === 0xc1 ? 'overlong encoding' : 'byte never valid in UTF-8';
      return { offset: i, byte: b, reason };
    }
    for (let k = 1; k <= need; k++) {
      if (i + k >= n) return { offset: i, byte: b, reason: 'multi-byte sequence cut off at the end' };
      const c = bytes[i + k];
      const lo = k === 1 ? min : 0x80, hi = k === 1 ? max : 0xbf;
      if (c < lo || c > hi) {
        let reason = `starts a ${need + 1}-byte character but byte ${i + k} (0x${c.toString(16).padStart(2, '0')}) is not a continuation byte`;
        if (k === 1 && c >= 0x80 && c <= 0xbf) {
          reason = b === 0xed ? 'UTF-16 surrogate (not allowed in UTF-8)'
            : b === 0xf4 ? 'code point above U+10FFFF' : 'overlong encoding';
        }
        return { offset: i, byte: b, reason };
      }
    }
    i += need + 1;
  }
  return null;
}

function decodeUtf8(bytes) {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}

// ---------- input parsing ----------

// Returns { bytes, format, notes } with bytes as given (not yet padded).
// format: 'auto' | 'hex' | 'base64' | 'base64url' | 'zip321'
export function parseInput(input, format = 'auto') {
  const raw = String(input ?? '').trim();
  if (!raw) throw new MemoError('empty-input', 'Paste a memo first.');
  const notes = [];

  const isUri = /^zcash:/i.test(raw) || /(^|[?&])memo(\.\d+)?=/.test(raw);
  if (format === 'zip321' || (format === 'auto' && isUri)) {
    if (!isUri) return { bytes: fromBase64(raw, true), format: 'zip321', notes };
    const query = raw.includes('?') ? raw.slice(raw.indexOf('?') + 1) : raw;
    const memos = [];
    for (const part of query.split('&')) {
      const m = part.match(/^memo(\.\d+)?=(.*)$/);
      if (m) memos.push({ index: m[1] ? Number(m[1].slice(1)) : 0, value: m[2] });
    }
    if (!memos.length) throw new MemoError('no-memo-param', 'This payment URI has no memo= parameter.');
    if (memos.length > 1) notes.push(`The URI has ${memos.length} memos; showing the first (memo${memos[0].index ? '.' + memos[0].index : ''}).`);
    return { bytes: fromBase64(memos[0].value, true), format: 'zip321', notes };
  }

  if (format === 'hex') return { bytes: fromHex(raw), format, notes };
  if (format === 'base64') return { bytes: fromBase64(raw, false), format, notes };
  if (format === 'base64url') return { bytes: fromBase64(raw, true), format, notes };

  // auto
  const compact = raw.replace(/[\s:]/g, '').replace(/^0x/i, '');
  if (/^[0-9a-fA-F]+$/.test(compact) && (compact.length % 2 === 0 || compact.length > 16)) {
    if (compact.length % 2) throw new MemoError('odd-hex', `Looks like hex but has an odd number of digits (${compact.length}); every byte needs two. If it is base64, pick the format.`);
    return { bytes: fromHex(raw), format: 'hex', notes };
  }
  const s = raw.replace(/\s/g, '');
  if (/[+/]/.test(s) || /=$/.test(s)) return { bytes: fromBase64(raw, false), format: 'base64', notes };
  return { bytes: fromBase64(raw, true), format: 'base64url', notes };
}

// Pads to 512 bytes like librustzcash MemoBytes::from_bytes; rejects longer input.
export function toMemoBytes(bytes) {
  if (bytes.length > MEMO_LEN) {
    throw new MemoError('too-long', `Memo is ${bytes.length} bytes; the maximum is ${MEMO_LEN}.`, { length: bytes.length });
  }
  const memo = new Uint8Array(MEMO_LEN);
  memo.set(bytes);
  return memo;
}

// Index just past the last non-zero byte (librustzcash MemoBytes::as_slice).
export function significantLength(bytes) {
  let end = bytes.length;
  while (end > 0 && bytes[end - 1] === 0) end--;
  return end;
}

// ---------- ZIP 302 classification ----------

export function classify(memo) {
  if (memo.length !== MEMO_LEN) throw new MemoError('bad-size', `A memo field is exactly ${MEMO_LEN} bytes (got ${memo.length}).`);
  const first = memo[0];
  const used = significantLength(memo);
  const base = { firstByte: first, significantLength: used };

  if (first <= 0xf4) {
    const body = memo.subarray(0, used);
    const err = utf8Error(body);
    if (err) {
      return { ...base, kind: 'invalid-utf8', label: 'Text memo with invalid UTF-8', error: err,
        message: `Invalid UTF-8 at byte ${err.offset} (0x${err.byte.toString(16).padStart(2, '0')}): ${err.reason}.` };
    }
    const text = decodeUtf8(body);
    const r = { ...base, kind: 'text', label: used ? 'Text' : 'Text (empty string)', text };
    if (!used) r.message = 'All 512 bytes are zero: an empty text. Wallets should send 0xF6 for "no memo" instead.';
    else if (body.includes(0)) r.message = 'The text contains zero bytes (U+0000) before the padding; some wallets cut it at the first one.';
    return r;
  }
  if (first === 0xf5) {
    return { ...base, kind: 'legacy', label: 'Private-agreement data (0xF5)',
      message: 'ZIP 302: make no assumptions about this memo; 0xF5 was used ambiguously by private agreement in the past, new apps should use 0xFF. librustzcash reports it as an unknown (future) memo.' };
  }
  if (first === 0xf6) {
    if (used === 1) return { ...base, kind: 'empty', label: 'No memo', message: '0xF6 followed by 511 zero bytes: the sender left the memo empty.' };
    return { ...base, kind: 'future', label: 'Reserved for future use (0xF6)',
      message: '0xF6 with non-zero bytes after it is reserved by ZIP 302 for future formats; current wallets cannot read it.' };
  }
  if (first <= 0xfe) {
    return { ...base, kind: 'future', label: `Reserved for future use (0x${first.toString(16).toUpperCase()})`,
      message: 'First bytes 0xF7 to 0xFE are reserved by ZIP 302 for future memo formats; current wallets cannot read it.' };
  }
  return { ...base, kind: 'arbitrary', label: 'Arbitrary data (0xFF)', payload: memo.subarray(1),
    message: 'ZIP 302: 0xFF marks arbitrary data with a private structure; the other 511 bytes are unconstrained.' };
}

export function inspect(input, format = 'auto') {
  const parsed = parseInput(input, format);
  const memo = toMemoBytes(parsed.bytes);
  const notes = [...parsed.notes];
  if (parsed.bytes.length < MEMO_LEN) {
    notes.push(`Input is ${parsed.bytes.length} bytes; padded with ${MEMO_LEN - parsed.bytes.length} zero bytes to 512` +
      (parsed.format === 'zip321' ? ' as ZIP 321 specifies.' : '.'));
  }
  return { format: parsed.format, inputLength: parsed.bytes.length, memo, notes, ...classify(memo) };
}

// ---------- encoding ----------

const segmenter = typeof Intl !== 'undefined' && Intl.Segmenter ? new Intl.Segmenter(undefined, { granularity: 'grapheme' }) : null;

function graphemes(text) {
  return segmenter ? Array.from(segmenter.segment(text), (s) => s.segment) : Array.from(text);
}

const utf8Len = (s) => new TextEncoder().encode(s).length;

// librustzcash Memo::from_str: "" -> Empty (0xF6), else Text if <= 512 bytes.
export function encodeText(text) {
  const bytes = new TextEncoder().encode(text);
  const codePoints = Array.from(text);
  const clusters = graphemes(text);
  const costs = new Map();
  for (const c of codePoints) {
    const n = utf8Len(c);
    if (n > 1) costs.set(c, { char: c, bytes: n, count: (costs.get(c)?.count ?? 0) + 1 });
  }
  const r = {
    byteLength: bytes.length,
    codePoints: codePoints.length,
    graphemes: clusters.length,
    remaining: MEMO_LEN - bytes.length,
    multibyte: [...costs.values()].sort((a, b) => b.bytes - a.bytes || b.count - a.count),
    notes: [],
  };
  if (typeof text.isWellFormed === 'function' && !text.isWellFormed()) r.notes.push('Contains an unpaired surrogate; it is sent as U+FFFD.');
  if (bytes.length > MEMO_LEN) {
    let used = 0, fit = '';
    for (const g of clusters) {
      const n = utf8Len(g);
      if (used + n > MEMO_LEN) break;
      used += n;
      fit += g;
    }
    return { ...r, kind: 'too-long', error: `Too long: ${bytes.length} bytes, maximum 512 (${bytes.length - MEMO_LEN} over).`,
      fits: { text: fit, bytes: used, graphemes: graphemes(fit).length } };
  }
  let memo;
  if (!bytes.length) {
    memo = new Uint8Array(MEMO_LEN);
    memo[0] = 0xf6;
    r.notes.push('An empty memo is encoded as 0xF6 + 511 zero bytes ("no memo").');
  } else {
    memo = toMemoBytes(bytes);
    if (bytes[bytes.length - 1] === 0) r.notes.push('Trailing U+0000 characters are indistinguishable from padding and are dropped by readers.');
  }
  return { ...r, kind: bytes.length ? 'text' : 'empty', memo, hex: toHex(memo),
    // librustzcash zip321::memo_to_base64 encodes MemoBytes::as_slice (padding stripped).
    base64url: toBase64(memo.subarray(0, significantLength(memo)), true) };
}
