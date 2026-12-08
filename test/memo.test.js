// Vectors and sources:
// - librustzcash zcash_protocol memo.rs tests (memo_from_str, future_memo, arbitrary_memo):
//   https://github.com/zcash/librustzcash/blob/81e923077c4e9965f1c487da49dceac7a7fc7c00/components/zcash_protocol/src/memo.rs
//   The two 512-byte arrays are in vectors/librustzcash-memo.json, extracted from that file by script.
// - librustzcash zip321 lib.rs tests (test_zip321_memos, spec examples, memo=aGk):
//   https://github.com/zcash/librustzcash/blob/81e923077c4e9965f1c487da49dceac7a7fc7c00/components/zip321/src/lib.rs
// - ZIP 302 (first-byte classes): https://github.com/zcash/zips/blob/c300071147f5dc64598b1881aa92722e6cb89164/zips/zip-0302.rst
// - ZIP 321 (memo parameter, examples): https://github.com/zcash/zips/blob/c300071147f5dc64598b1881aa92722e6cb89164/zips/zip-0321.rst
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import {
  inspect, encodeText, classify, parseInput, toMemoBytes, utf8Error, fromBase64, toBase64, fromHex, toHex, MEMO_LEN,
} from '../memo.js';

const lrz = JSON.parse(readFileSync(new URL('./vectors/librustzcash-memo.json', import.meta.url)));

const memoOf = (first, rest = 0) => { const m = new Uint8Array(MEMO_LEN).fill(rest); m[0] = first; return m; };
const code = (fn) => { try { fn(); } catch (e) { return e.code; } return null; };

const LONG_PREFIX =
  'thiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiis ' +
  'iiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiiis ' +
  'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa ' +
  'veeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeeryyyyyyyyyyyyyyyyyyyyyyyyyy ' +
  'looooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooooong ' +
  'meeeeeeeeeeeeeeeeeeemooooooooooooooooooooooooooooooooooooooooooooooooooooooooooo ';

// ---------- librustzcash memo.rs ----------

test('memo.rs memo_from_str: "" encodes to 0xF6 + 511 zeros (byte-exact)', () => {
  const e = encodeText('');
  assert.equal(e.hex, lrz.empty_string);
  assert.equal(e.kind, 'empty');
  assert.equal(inspect(e.hex).kind, 'empty');
});

test('memo.rs memo_from_str: "just short enough" 512-byte text (byte-exact)', () => {
  const text = LONG_PREFIX + "but it's just short enough";
  const e = encodeText(text);
  assert.equal(e.byteLength, 512);
  assert.equal(e.remaining, 0);
  assert.equal(e.hex, lrz.just_short_enough);
  const d = inspect(lrz.just_short_enough, 'hex');
  assert.equal(d.kind, 'text');
  assert.equal(d.text, text);
});

test('memo.rs memo_from_str: "a bit too long" is rejected as TooLong(513)', () => {
  const e = encodeText(LONG_PREFIX + "but it's now a bit too long");
  assert.equal(e.kind, 'too-long');
  assert.equal(e.byteLength, 513);
  assert.equal(e.hex, undefined);
  assert.equal(e.fits.bytes, 512);
});

test('memo.rs future_memo: [0xFE; 512] is a future memo', () => {
  assert.equal(classify(new Uint8Array(512).fill(0xfe)).kind, 'future');
});

test('memo.rs arbitrary_memo: 0xFF + [42; 511] is arbitrary data with the 511 bytes intact', () => {
  const m = memoOf(0xff, 42);
  const r = inspect(toHex(m));
  assert.equal(r.kind, 'arbitrary');
  assert.deepEqual(Array.from(r.payload), new Array(511).fill(42));
});

test('memo.rs MemoBytes::from_bytes: >512 bytes rejected, shorter input zero-padded', () => {
  assert.equal(code(() => toMemoBytes(new Uint8Array(513))), 'too-long');
  const m = toMemoBytes(Uint8Array.of(1, 2));
  assert.equal(m.length, 512);
  assert.deepEqual(Array.from(m.subarray(0, 3)), [1, 2, 0]);
});

// ---------- ZIP 302 first-byte classes, all 256 values ----------

test('ZIP 302: every first byte 0x00-0xFF (rest zero) lands in the right class', () => {
  for (let b = 0; b < 256; b++) {
    const r = classify(memoOf(b));
    let want;
    if (b === 0) want = 'text'; // all zero: empty string
    else if (b < 0x80) want = 'text';
    else if (b <= 0xf4) want = 'invalid-utf8'; // lone lead/continuation byte
    else if (b === 0xf5) want = 'legacy';
    else if (b === 0xf6) want = 'empty';
    else if (b <= 0xfe) want = 'future';
    else want = 'arbitrary';
    assert.equal(r.kind, want, `first byte 0x${b.toString(16)}`);
  }
});

test('ZIP 302: 0xF6 with any non-zero byte after it is reserved (future), not empty', () => {
  for (const pos of [1, 255, 511]) {
    const m = memoOf(0xf6);
    m[pos] = 1;
    assert.equal(classify(m).kind, 'future', `non-zero at ${pos}`);
  }
});

test('ZIP 302: text strips trailing zeros only, keeps embedded NULs and warns', () => {
  const m = toMemoBytes(new TextEncoder().encode('a\0b'));
  const r = classify(m);
  assert.equal(r.kind, 'text');
  assert.equal(r.text, 'a\0b');
  assert.match(r.message, /zero bytes/);
  const z = classify(new Uint8Array(512));
  assert.equal(z.text, '');
  assert.equal(z.label, 'Text (empty string)');
});

test('ZIP 302: 0xF5 is reported as private-agreement data, not text', () => {
  const r = classify(memoOf(0xf5, 7));
  assert.equal(r.kind, 'legacy');
  assert.match(r.message, /0xFF/);
});

test('classify rejects a buffer that is not 512 bytes', () => {
  assert.equal(code(() => classify(new Uint8Array(511))), 'bad-size');
});

// ---------- UTF-8 validation and error offsets ----------

test('invalid UTF-8 is named with its byte offset', () => {
  const cases = [
    ['616263ff', 3, /never valid/],
    ['61c3', 1, /cut off/],
    ['c080', 0, /overlong/],
    ['e08080', 0, /overlong/],
    ['eda080', 0, /surrogate/],
    ['f4908080', 0, /above U\+10FFFF/],
    ['41806162', 1, /continuation/],
    ['e282', 0, /cut off/],
    ['e2822041', 0, /byte 2 \(0x20\) is not a continuation/],
  ];
  for (const [hex, off, re] of cases) {
    const r = inspect(hex, 'hex');
    assert.equal(r.kind, 'invalid-utf8', hex);
    assert.equal(r.error.offset, off, hex);
    assert.match(r.error.reason, re, hex);
    assert.match(r.message, new RegExp(`byte ${off}`));
  }
});

test('UTF-8 validator agrees with TextDecoder(fatal) on all 1-2 byte inputs and 50k random inputs', () => {
  const dec = new TextDecoder('utf-8', { fatal: true });
  const ok = (b) => { try { dec.decode(b); return true; } catch { return false; } };
  for (let a = 0; a < 256; a++) {
    assert.equal(utf8Error(Uint8Array.of(a)) === null, ok(Uint8Array.of(a)));
    for (let b = 0; b < 256; b++) {
      const x = Uint8Array.of(a, b);
      assert.equal(utf8Error(x) === null, ok(x), toHex(x));
    }
  }
  let seed = 12345;
  const rnd = () => (seed = (seed * 1103515245 + 12345) >>> 0) >>> 16;
  const leads = [0xe0, 0xe1, 0xed, 0xef, 0xf0, 0xf1, 0xf4, 0xf5, 0xc2, 0x41];
  for (let i = 0; i < 50000; i++) {
    const n = 1 + (rnd() % 6);
    const x = new Uint8Array(n);
    for (let k = 0; k < n; k++) x[k] = k === 0 ? leads[rnd() % leads.length] : 0x80 + (rnd() % 0x50) - (rnd() % 4 ? 0 : 0x40);
    assert.equal(utf8Error(x) === null, ok(x), toHex(x));
  }
});

// ---------- ZIP 321 memo= values ----------

test('ZIP 321 example 1: memo=VGhpcyBpcyBhIHNpbXBsZSBtZW1vLg is "This is a simple memo."', () => {
  const uri = 'zcash:ztestsapling10yy2ex5dcqkclhc7z7yrnjq2z6feyjad56ptwlfgmy77dmaqqrl9gyhprdx59qgmsnyfska2kez?amount=1&memo=VGhpcyBpcyBhIHNpbXBsZSBtZW1vLg&message=Thank%20you%20for%20your%20purchase';
  for (const input of [uri, 'VGhpcyBpcyBhIHNpbXBsZSBtZW1vLg']) {
    const r = inspect(input);
    assert.equal(r.kind, 'text');
    assert.equal(r.text, 'This is a simple memo.');
  }
  assert.equal(inspect(uri).format, 'zip321');
  assert.equal(encodeText('This is a simple memo.').base64url, 'VGhpcyBpcyBhIHNpbXBsZSBtZW1vLg');
});

test('ZIP 321 example 2: memo.1 unicode memo "This is a unicode memo ✨🦄🏆🎉"', () => {
  const uri = 'zcash:?address=tmEZhbWHTpdKMw5it8YDspUXSMGQyFwovpU&amount=123.456&address.1=ztestsapling10yy2ex5dcqkclhc7z7yrnjq2z6feyjad56ptwlfgmy77dmaqqrl9gyhprdx59qgmsnyfska2kez&amount.1=0.789&memo.1=VGhpcyBpcyBhIHVuaWNvZGUgbWVtbyDinKjwn6aE8J-PhvCfjok';
  const r = inspect(uri);
  assert.equal(r.text, 'This is a unicode memo ✨🦄🏆🎉');
  assert.equal(encodeText('This is a unicode memo ✨🦄🏆🎉').base64url, 'VGhpcyBpcyBhIHVuaWNvZGUgbWVtbyDinKjwn6aE8J-PhvCfjok');
});

test('zip321 lib.rs: JSON memo, two-memo URI and memo=aGk', () => {
  const json = '{ "key": "This is a JSON-structured memo." }';
  assert.equal(encodeText(json).base64url, 'eyAia2V5IjogIlRoaXMgaXMgYSBKU09OLXN0cnVjdHVyZWQgbWVtby4iIH0');
  const uri = 'zcash:?address=tmEZhbWHTpdKMw5it8YDspUXSMGQyFwovpU&amount=123.456&memo=eyAia2V5IjogIlRoaXMgaXMgYSBKU09OLXN0cnVjdHVyZWQgbWVtby4iIH0&address.1=ztestsapling10yy2ex5dcqkclhc7z7yrnjq2z6feyjad56ptwlfgmy77dmaqqrl9gyhprdx59qgmsnyfska2kez&amount.1=0.789&memo.1=VGhpcyBpcyBhIHVuaWNvZGUgbWVtbyDinKjwn6aE8J-PhvCfjok';
  const r = inspect(uri);
  assert.equal(r.text, json);
  assert.match(r.notes.join(' '), /2 memos/);
  assert.equal(inspect('memo=aGk').text, 'hi');
});

test('zip321 memo_to_base64 of the empty memo is the 1-byte slice 0xF6 ("9g"), which decodes back to empty', () => {
  assert.equal(encodeText('').base64url, '9g');
  assert.equal(inspect('9g', 'zip321').kind, 'empty');
});

test('ZIP 321 base64url: "=" padding and non-canonical trailing bits are rejected', () => {
  assert.equal(code(() => inspect('aGk=', 'zip321')), 'padding');
  assert.equal(code(() => inspect('memo=aGk=')), 'padding');
  assert.equal(code(() => inspect('VGhpcyBpcyBhIHNpbXBsZSBtZW1vLh', 'base64url')), 'non-canonical');
  assert.equal(code(() => inspect('aGl', 'base64url')), 'non-canonical');
  assert.equal(code(() => inspect('aGkxY', 'base64url')), 'bad-length');
  assert.equal(code(() => inspect('a+b/', 'base64url')), 'bad-base64');
  assert.equal(code(() => inspect('zcash:t1abc?amount=1')), 'no-memo-param');
});

test('decoded memo over 512 bytes is rejected (ZIP 321 MUST NOT exceed 512)', () => {
  const b64 = toBase64(new Uint8Array(513).fill(0x61), true);
  const e = (() => { try { inspect(b64, 'zip321'); } catch (x) { return x; } })();
  assert.equal(e.code, 'too-long');
  assert.equal(e.length, 513);
});

// ---------- hex / base64 input handling ----------

test('hex: 1024 digits ok, 1023/1025 odd, 1026 too long; 0x, spaces and colons accepted', () => {
  const full = lrz.empty_string;
  assert.equal(full.length, 1024);
  assert.equal(inspect(full).kind, 'empty');
  assert.equal(inspect(full).format, 'hex');
  assert.equal(code(() => inspect(full.slice(0, 1023))), 'odd-hex');
  assert.equal(code(() => inspect(full + '0')), 'odd-hex');
  assert.equal(code(() => inspect(full + '00')), 'too-long');
  assert.equal(inspect('0x' + full).kind, 'empty');
  assert.equal(inspect(full.match(/../g).join(':')).kind, 'empty'); // librustzcash Debug format
  assert.equal(inspect('68 69\n0a').text, 'hi\n');
  assert.equal(code(() => fromHex('6g')), 'bad-hex');
});

test('base64 (standard, padded or not) and base64url decode the same bytes', () => {
  const bytes = Uint8Array.of(0xfb, 0xff, 0xbf, 0x00, 0x01);
  const std = toBase64(bytes, false);
  const url = toBase64(bytes, true);
  assert.equal(std, '+/+/AAE=');
  assert.equal(url, '-_-_AAE');
  assert.deepEqual(fromBase64(std, false), bytes);
  assert.deepEqual(fromBase64(std.replace(/=+$/, ''), false), bytes);
  assert.deepEqual(fromBase64(url, true), bytes);
  assert.equal(parseInput(std).format, 'base64');
  assert.equal(parseInput(url).format, 'base64url');
  assert.equal(code(() => fromBase64('aGk===', false)), 'padding');
});

test('short input is padded to 512 with a note', () => {
  const r = inspect('aGk', 'base64url');
  assert.equal(r.inputLength, 2);
  assert.equal(r.memo.length, 512);
  assert.match(r.notes.join(' '), /padded with 510 zero bytes/);
});

test('empty input is a named error', () => {
  assert.equal(code(() => inspect('   ')), 'empty-input');
});

// ---------- encoding: byte counting and limits ----------

test('multi-byte counting: é 2, Ж 2, 漢 3, 🦄 4; ZWJ family is 1 grapheme, 5 code points, 18 bytes', () => {
  assert.equal(encodeText('é').byteLength, 2);
  assert.equal(encodeText('Ж').byteLength, 2);
  assert.equal(encodeText('漢').byteLength, 3);
  assert.equal(encodeText('🦄').byteLength, 4);
  const fam = encodeText('👨‍👩‍👧');
  assert.equal(fam.byteLength, 18);
  assert.equal(fam.codePoints, 5);
  assert.equal(fam.graphemes, 1);
  const m = encodeText('aЖЖ漢');
  assert.deepEqual(m.multibyte.map((x) => [x.char, x.bytes, x.count]), [['漢', 3, 1], ['Ж', 2, 2]]);
});

test('limits: 256 Cyrillic letters fit exactly, 257 do not; 128 emoji fit', () => {
  assert.equal(encodeText('Ж'.repeat(256)).remaining, 0);
  const over = encodeText('Ж'.repeat(257));
  assert.equal(over.kind, 'too-long');
  assert.equal(over.fits.graphemes, 256);
  assert.equal(encodeText('🦄'.repeat(128)).kind, 'text');
  assert.equal(encodeText('🦄'.repeat(129)).kind, 'too-long');
});

test('cut point never splits a character or grapheme cluster', () => {
  const r = encodeText('a'.repeat(510) + '🦄');
  assert.equal(r.kind, 'too-long');
  assert.equal(r.fits.bytes, 510);
  const fam = encodeText('a'.repeat(500) + '👨‍👩‍👧');
  assert.equal(fam.fits.bytes, 500);
});

test('trailing NUL in text is flagged (it reads back as padding)', () => {
  const r = encodeText('hi\0');
  assert.match(r.notes.join(' '), /U\+0000/);
  assert.equal(inspect(r.hex).text, 'hi');
});

test('round trip: encode -> hex and -> ZIP 321 base64url -> inspect gives the same text', () => {
  const texts = ['This is a simple memo.', 'Привет, мир', '支付 1 ZEC 谢谢', 'Olá ✨🦄🏆🎉', LONG_PREFIX + "but it's just short enough", '{"zap1":"attest"}', 'é'.repeat(256)];
  for (const t of texts) {
    const e = encodeText(t);
    assert.equal(e.hex.length, 1024);
    assert.equal(inspect(e.hex).text, t);
    assert.equal(inspect(e.base64url, 'zip321').text, t);
    assert.equal(inspect('zcash:zs1x?amount=1&memo=' + e.base64url).text, t);
  }
});
