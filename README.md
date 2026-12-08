# Memo Inspector

Read and write Zcash shielded memos (ZIP 302) in the browser. Nothing is sent anywhere: the page makes no network requests (its Content-Security-Policy blocks them).

**Live:** https://apeirs.github.io/memo-inspector/ (append `#dark` or `#light` to force a theme)

## What it does

**Inspect a memo.** Paste a memo as hex (the 1024-character `memo` field from node RPC output; `0x`, spaces and `aa:bb:` colons are accepted), base64, a ZIP 321 base64url `memo=` value, or a whole `zcash:` payment link. The format is detected and can be overridden. The memo is classified per [ZIP 302](https://zips.z.cash/zip-0302):

| First byte | Result |
|---|---|
| `0x00`-`0xF4` | Text: trailing zero bytes stripped, decoded as UTF-8. Invalid UTF-8 is reported with the byte offset and reason, and shown with replacement characters |
| `0xF5` | Private-agreement data (legacy). ZIP 302 says make no other assumption; librustzcash treats it as an unknown future memo |
| `0xF6` + 511 zeros | No memo |
| `0xF6` + anything else, `0xF7`-`0xFE` | Reserved for future formats |
| `0xFF` | Arbitrary data; the 511 bytes after it are shown as a hex dump |

Inputs shorter than 512 bytes are zero-padded (as ZIP 321 specifies); longer ones are rejected. Named errors: odd hex length, bad characters, `=` padding in a ZIP 321 value, non-canonical base64 endings, more than 512 bytes.

**Write a memo.** Type text and see its UTF-8 size against the 512-byte limit as you type, which characters cost more than one byte (Cyrillic and accented Latin 2, CJK 3, emoji 4, and emoji sequences more), and where it would have to be cut (never inside a character). Outputs the ZIP 321 `memo=` value (base64url without padding, trailing zeros stripped as librustzcash does) and the full 512-byte hex.

## Files

- `memo.js`: the decoder/encoder, no dependencies, works in browsers and Node 18+
- `index.html`, `app.js`, `style.css`, `theme.js`: the page, plain HTML and JavaScript with no build step
- `test/memo.test.js`: tests

## Tests

```
node --test test/
```

28 tests, no dependencies. Vectors come from:

- librustzcash [`zcash_protocol/src/memo.rs`](https://github.com/zcash/librustzcash/blob/81e923077c4e9965f1c487da49dceac7a7fc7c00/components/zcash_protocol/src/memo.rs) tests: the empty memo and the 512-byte "just short enough" memo byte-exact, the 513-byte rejection, `[0xFE; 512]` as a future memo, `0xFF` + `[42; 511]` as arbitrary data
- librustzcash [`zip321/src/lib.rs`](https://github.com/zcash/librustzcash/blob/81e923077c4e9965f1c487da49dceac7a7fc7c00/components/zip321/src/lib.rs) memo tests (simple, JSON and unicode memos, `memo=aGk`)
- [ZIP 321](https://github.com/zcash/zips/blob/c300071147f5dc64598b1881aa92722e6cb89164/zips/zip-0321.rst) payment URI examples, and all 256 first-byte classes from [ZIP 302](https://github.com/zcash/zips/blob/c300071147f5dc64598b1881aa92722e6cb89164/zips/zip-0302.rst)
- The UTF-8 validator is checked against the platform's strict `TextDecoder` on every 1- and 2-byte input and 50,000 random sequences

| Inspect a payment link | Invalid UTF-8 | Write a memo | Over the limit |
|---|---|---|---|
| ![](screenshots/inspect-zip321-light.png) | ![](screenshots/inspect-invalid-dark.png) | ![](screenshots/encode-cyrillic-dark.png) | ![](screenshots/encode-over-light.png) |

## Licence

MIT
