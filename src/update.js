// The optional update notice. It asks GitHub for the newest version number and sends nothing about the person.
const LATEST = 'https://api.github.com/repos/Abithdas/keeb-controls/releases/latest';

const parts = version => /^v?(\d+)\.(\d+)\.(\d+)$/.exec(version)?.slice(1).map(Number);
export function isNewer(candidate, current) {
  const [a, b] = [parts(candidate), parts(current)];
  if (!a || !b) return false;
  const i = a.findIndex((n, at) => n !== b[at]);
  return i >= 0 && a[i] > b[i];
}

// Gives back the newer version's name, or null.
export async function newerVersion(current, get = fetch) {
  const reply = await get(LATEST, { referrerPolicy: 'no-referrer', credentials: 'omit' });
  if (!reply.ok) throw new Error('GitHub did not answer');
  const { tag_name: tag } = await reply.json();
  return isNewer(tag, current) ? tag : null;
}
