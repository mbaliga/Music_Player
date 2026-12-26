// home-network.js — which server addresses count as "on your own network", where Runout may use plain http (owner's decision, 25 Dec 2026).
//
// Android's network security config can't name address ranges, so the app allows plain http in its manifest config and this check is
// what keeps plain http to home-network servers only: every public address still needs https.
//   home network = loopback, private IPv4 (10/8, 172.16/12, 192.168/16), link-local (169.254/16, fe80::/10), IPv6 unique-local
//   (fc00::/7), and names that only resolve inside a home network (a single label like "nas", or ending .local / .lan / .home.arpa /
//   .internal / .home).

const LOOPBACK = new Set(['localhost', '127.0.0.1', '::1', '[::1]']);
const HOME_SUFFIX = /\.(local|lan|home\.arpa|internal|home)$/i;

export const isLoopbackHost = (host) => LOOPBACK.has(String(host || '').toLowerCase()) || /^127\.\d+\.\d+\.\d+$/.test(String(host || ''));

function ipv4(host) {
  const m = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(host);
  if (!m) return null;
  const o = m.slice(1).map(Number);
  return o.every((n) => n <= 255) ? o : null;
}

/** true when plain http to this host stays on the listener's own network (or this phone). */
export function isHomeNetworkHost(rawHost) {
  const host = String(rawHost || '').toLowerCase().replace(/\.$/, '');
  if (!host) return false;
  if (isLoopbackHost(host)) return true;
  const v4 = ipv4(host);
  if (v4) {
    const [a, b] = v4;
    return a === 10 || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 169 && b === 254);
  }
  if (host.startsWith('[') || host.includes(':')) {
    const h = host.replace(/^\[|\]$/g, '');
    return /^f[cd][0-9a-f]{0,2}:/.test(h) || /^fe[89ab][0-9a-f]?:/.test(h);
  }
  if (!host.includes('.')) return true;          // "nas", "jukebox": a bare name only a home network's own DNS answers
  return HOME_SUFFIX.test(host);
}

/** The one line the app shows wherever a home-network server can be entered. */
export const HOME_HTTP_NOTE = 'A server on your home Wi-Fi can use http://, but then its traffic, password included, is not encrypted.';
