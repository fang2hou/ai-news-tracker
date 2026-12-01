function ipv4Bytes(address: string): readonly number[] | null {
  const parts = address.split(".");
  if (parts.length !== 4 || !parts.every((part) => /^(?:0|[1-9]\d{0,2})$/u.test(part))) {
    return null;
  }
  const bytes = parts.map(Number);
  return bytes.every((byte) => byte <= 255) ? bytes : null;
}

/**
 * Whether an address is one a Worker may reach: public IPv4, or global unicast IPv6. Everything
 * else is refused, including loopback, private, shared, link-local, multicast, documentation and
 * benchmarking ranges, IPv4-mapped and NAT64 IPv6, 6to4, Teredo, and anything that does not
 * parse as an address.
 */
export function isPublicAddress(address: string): boolean {
  const bytes = ipv4Bytes(address);
  if (bytes !== null) {
    const [a = 0, b = 0, c = 0] = bytes;
    return !(
      a === 0 ||
      a === 10 ||
      a === 127 ||
      a >= 224 ||
      (a === 100 && b >= 64 && b <= 127) ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && (b === 168 || (b === 0 && (c === 0 || c === 2)) || (b === 88 && c === 99))) ||
      (a === 198 && (b === 18 || b === 19 || (b === 51 && c === 100))) ||
      (a === 203 && b === 0 && c === 113)
    );
  }
  if (!address.includes(":") || !/^[\da-f:.]+$/iu.test(address)) return false;
  const canonical = URL.parse(`http://[${address}]/`);
  if (canonical === null) return false;
  const [first = "", second = ""] = canonical.hostname.slice(1, -1).split(":");
  const a = Number.parseInt(first, 16);
  const b = second === "" ? 0 : Number.parseInt(second, 16);
  // Only 2000::/3 is global unicast; within it, 2001::/23 holds protocol assignments and
  // Teredo, 2001:db8::/32 and 3fff::/20 are documentation, and 2002::/16 is 6to4.
  return (
    a >= 0x2000 &&
    a < 0x4000 &&
    !(a === 0x2001 && (b < 0x200 || b === 0xdb8)) &&
    a !== 0x2002 &&
    !(a === 0x3fff && b < 0x1000)
  );
}

/** The address a URL hostname names literally, or null when it is a name to resolve. */
export function literalAddress(hostname: string): string | null {
  if (hostname.startsWith("[") && hostname.endsWith("]")) return hostname.slice(1, -1);
  return ipv4Bytes(hostname) === null ? null : hostname;
}
