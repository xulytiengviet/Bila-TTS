// The CVSS token and the optional pronunciation variant identify a reading.
// The model only receives phones from this table, including when the user dictated CQN.
export function lexicon(tsv) {
  const byCode = new Map(),
    bySpelling = new Map();
  for (const row of tsv.trimEnd().split('\n')) {
    const [code, ...fields] = row.split('\t'),
      readings = [];
    for (let i = 0; i < fields.length; i += 3) {
      readings.push({ word: fields[i], phone: fields[i + 1] });
      if (fields[i + 2] === '1') bySpelling.set(fields[i], { code, variant: i / 3 });
    }
    byCode.set(code, readings);
  }
  return { byCode, bySpelling };
}
function caseLike(source, value) {
  if (source === source.toUpperCase()) return value.toUpperCase();
  return source[0] === source[0].toUpperCase() ? value[0].toUpperCase() + value.slice(1) : value;
}
const tokens = (s) => s.normalize('NFC').match(/\p{L}+|[^\p{L}]+/gu) ?? [];
const isWord = (s) => /^\p{L}/u.test(s);
export function encodeText(text, lex, oracle) {
  const variants = [],
    unknown = [];
  const cvss = tokens(text)
    .map((token) => {
      if (!isWord(token)) return token;
      const row = lex.bySpelling.get(token.toLowerCase());
      variants.push(row?.variant ?? 0);
      if (!row) {
        unknown.push(token);
        return oracle?.fromCqn(token).cvss ?? token;
      }
      return caseLike(token, row.code);
    })
    .join('');
  return { cvss, variants, unknown };
}
export function inspectText(cvss, lex, variants = []) {
  const rows = [],
    missing = [],
    unhandled = [],
    phrases = [];
  let chunk = '',
    n = 0,
    decode = '';
  const digitCodes = 'kogy motf hai ba bonb namo sauj bayz tamj chinj'.split(' ');
  const append = (phone) => {
    if (chunk.length + phone.length > 100) flush();
    chunk += (chunk ? ' ' : '') + phone;
  };
  const flush = () => {
    if (chunk.trim()) phrases.push(/[.,!?]$/.test(chunk) ? chunk : chunk + '.');
    chunk = '';
  };
  for (const token of tokens(cvss)) {
    if (isWord(token)) {
      const choices = lex.byCode.get(token.toLowerCase()) ?? [];
      const selected = variants[n] ?? 0,
        reading = choices[selected];
      rows.push({ code: token, choices, selected, index: n++ });
      decode += reading ? caseLike(token, reading.word) : token;
      if (!reading?.phone) {
        missing.push(token);
        continue;
      }
      append(reading.phone);
    } else {
      decode += token;
      for (const ch of token) {
        if (/[0-9]/.test(ch)) append(lex.byCode.get(digitCodes[Number(ch)])[0].phone);
        else if (/[.,!?;:…]/u.test(ch)) {
          const p = ch === '…' ? '.' : /[;:]/.test(ch) ? ',' : ch;
          if (chunk && !/[.,!?]$/.test(chunk)) chunk += p;
          if (/[.!?]/.test(p)) flush();
        } else if (ch === '\n') flush();
        else if (/[\p{N}\p{S}]/u.test(ch)) unhandled.push(ch);
      }
    }
  }
  flush();
  return {
    decoded: decode,
    rows,
    missing: [...new Set(missing)],
    unhandled: [...new Set(unhandled)],
    phrases,
  };
}

// UTF-8 bytes -> two Base27 digits (most significant first), then CRT phase in Z/108.
// A phase advances for every symbol. The receiver checks it before reading any phones.
export function ringEncode(text) {
  const bytes = new TextEncoder().encode(text),
    out = new Uint8Array(bytes.length * 2);
  let i = 0;
  for (const b of bytes)
    for (const r of [Math.floor(b / 27), b % 27]) {
      const q = i % 4;
      out[i++] = r + 27 * ((((3 * (q - r)) % 4) + 4) % 4);
    }
  return out;
}
export function ringDecode(states) {
  if (states.length % 2) throw Error('Thiếu ký hiệu Base27.');
  const bytes = new Uint8Array(states.length / 2);
  let hi = 0;
  for (let i = 0; i < states.length; i++) {
    const n = states[i];
    if (!Number.isInteger(n) || n < 0 || n >= 108 || n % 4 !== i % 4) throw Error('Sai pha vòng 108.');
    const digit = n % 27;
    if (i % 2 === 0) hi = digit;
    else {
      const b = hi * 27 + digit;
      if (b > 255) throw Error('Cặp Base27 ngoài miền byte.');
      bytes[i >> 1] = b;
    }
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
}
export function trits(state) {
  const d = state % 27;
  return [(d % 3) - 1, (Math.floor(d / 3) % 3) - 1, Math.floor(d / 9) - 1];
}
