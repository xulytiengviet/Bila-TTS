const base = new URL('./', import.meta.url);
export const here = (path) => new URL(path, base);
export async function response(path) {
  const res = await fetch(here(path));
  if (!res.ok) throw Error('Không tải được ' + path + ' (HTTP ' + res.status + ').');
  return res;
}
export async function readJson(path) {
  return (await response(path)).json();
}
export async function readBytes(path) {
  return (await response(path)).arrayBuffer();
}
export async function modelBytes(name, manifest, local, report) {
  const file = name + '.onnx',
    entry = manifest.files[file];
  if (!entry) throw Error('Thiếu đồ thị ' + name);
  const remote =
    'https://huggingface.co/' + manifest.repo + '/resolve/' + manifest.revision + '/' + file;
  const url = local ? here('models/' + file).href : remote;
  let cache;
  try {
    cache = await self.caches?.open('bila-nano-' + manifest.revision);
  } catch {}
  const checksum = async (bytes) => {
    if (bytes.byteLength !== entry.bytes) return false;
    const hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
    return [...hash].map((x) => x.toString(16).padStart(2, '0')).join('') === entry.sha256;
  };
  const cached = await cache?.match(url).catch(() => undefined);
  if (cached) {
    const bytes = await cached.arrayBuffer();
    if (await checksum(bytes)) return bytes;
    await cache.delete(url);
  }
  const title = file + ' · ' + Math.ceil(entry.bytes / 1e6) + ' MB';
  report('Đang tải ' + title);
  let res;
  try {
    res = await fetch(url);
  } catch {
    throw Error(
      'Không kết nối được kho trọng số (' + file + '). Thử lại hoặc mở bản Go với mô hình cục bộ.',
    );
  }
  if (!res.ok) throw Error('Không tải được ' + file + ' (HTTP ' + res.status + ').');
  const bytes = await res.arrayBuffer();
  if (!(await checksum(bytes))) throw Error('Tệp mô hình sai kích thước hoặc SHA-256: ' + file);
  if (cache)
    try {
      await cache.put(url, new Response(bytes));
    } catch {
      /* private mode or quota */
    }
  return bytes;
}
