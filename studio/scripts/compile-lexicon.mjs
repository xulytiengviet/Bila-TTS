// Compile published SEA-G2P Vietnamese entries to a CVNSS-keyed inventory using the author's local oracle.
import fs from 'node:fs';
import { createHash } from 'node:crypto';
import vm from 'node:vm';
import path from 'node:path';
const [converterFile, dictionaryFile, registryFile, destination] = process.argv.slice(2);
if (!destination)
  throw Error('node compile-lexicon.mjs converter.js sea_g2p.bin registry-v1.tsv destination.tsv');
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
const code = fs.readFileSync(converterFile);
const dict = fs.readFileSync(dictionaryFile);
const registry = fs.readFileSync(registryFile);
if (
  digest(code) !== '8137cdf0949444f5e7cec215befc9391d768701c9dafc5f93adcf3d0e58ba708' ||
  digest(dict) !== '4346e690d0711ebc5231e7a42c5c88aaf6e40377e894b4617c018fd81c6f4096' ||
  digest(registry) !== 'ef9b4539bcb4a669a5a7c530757f45d6adc064b15ac659761e99aa4f737f1ae4'
)
  throw Error('Digest mismatch');
const context = vm.createContext({});
vm.runInContext(code.toString(), context, { filename: path.basename(converterFile) });
const codec = context.CVNSSConverter;
if (!codec.selfTest().ok) throw Error('Converter self-test failed');
if (dict.toString('ascii', 0, 4) !== 'SEAP' || dict.readUInt32LE(4) !== 2)
  throw Error('Expected SEAP v2');
const u32 = (n) => dict.readUInt32LE(n);
const stringAt = (index) => {
  const start = 48 + u32(u32(20) + index * 4);
  return dict.toString('utf8', start, dict.indexOf(0, start));
};
const phones = new Map();
function addReading(word, phone) {
  if (/^\p{L}+$/u.test(word) && !/[<>\s]/u.test(phone) && phone) phones.set(word, phone);
}
for (let i = 0, off = u32(24); i < u32(12); i++, off += 8) {
  const phone = stringAt(u32(off + 4));
  if (!phone.startsWith('<en>')) addReading(stringAt(u32(off)), phone);
}
for (let i = 0, off = u32(28); i < u32(16); i++, off += 12)
  addReading(stringAt(u32(off)), stringAt(u32(off + 4)));
const inventory = new Map();
const addCode = (key) => {
  if (!inventory.has(key)) {
    const info = codec.inspectWord(key);
    inventory.set(key, new Set([info.selected, ...info.candidates]));
  }
  return inventory.get(key);
};
for (const line of registry.toString().trimEnd().split('\n').slice(1)) addCode(line.split('\t', 1)[0]);
for (const word of phones.keys()) addCode(codec.fromCqn(word).cvss).add(word);
// Aliases can encode outside the structural registry. Make each forward edge explicit.
for (const words of inventory.values())
  for (const word of words) addCode(codec.fromCqn(word).cvss).add(word);
const rows = [...inventory.keys()].sort().map((key) => {
  const entries = [key];
  for (const word of inventory.get(key))
    entries.push(word, phones.get(word) ?? '', codec.fromCqn(word).cvss === key ? '1' : '0');
  return entries.join('\t');
});
fs.writeFileSync(destination, rows.join('\n') + '\n');
console.log(rows.length + ' CVNSS keys; ' + phones.size + ' SEA Vietnamese single-word entries');
