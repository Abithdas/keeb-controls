// A lighting profile as one line of text. It is the keyboard's normal profile file with one profile in it, compressed,
// so reading a code goes through the same checks as importing a file.
const MAX_BYTES = 200_000;

async function through(bytes, stream) {
  const reader = new Blob([bytes]).stream().pipeThrough(stream).getReader();
  const parts = [];
  let size = 0;
  for (let part = await reader.read(); !part.done; part = await reader.read()) {
    size += part.value.length;
    if (size > MAX_BYTES) {
      await reader.cancel();
      throw new RangeError('The lighting code is too long');
    }
    parts.push(part.value);
  }
  return new Uint8Array(await new Blob(parts).arrayBuffer());
}

export async function toCode(keyboard, text) {
  const bytes = await through(new TextEncoder().encode(text), new CompressionStream('deflate-raw'));
  const data = btoa(String.fromCharCode(...bytes)).replaceAll('+', '-').replaceAll('/', '_').replaceAll('=', '');
  return `keeb:${keyboard}:${data}`;
}

export async function fromCode(keyboard, code) {
  const [, kind, data] = /^keeb:([\w-]+):([\w-]+)$/.exec(code.replace(/\s/g, '')) ?? [];
  if (!data) throw new RangeError('That is not a lighting code. A code starts with "keeb:"');
  if (kind !== keyboard) throw new RangeError('That code is for the other keyboard');
  try {
    const bytes = Uint8Array.from(atob(data.replaceAll('-', '+').replaceAll('_', '/')), c => c.charCodeAt(0));
    return new TextDecoder().decode(await through(bytes, new DecompressionStream('deflate-raw')));
  } catch {
    throw new RangeError('That lighting code is damaged. Copy the whole line');
  }
}
