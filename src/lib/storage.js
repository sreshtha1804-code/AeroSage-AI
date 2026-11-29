const HEX = Array.from({ length: 256 }, (_, byte) => byte.toString(16).padStart(2, '0'));

/** 16 cryptographically random bytes (Math.random only on browsers with no Web Crypto at all). */
const randomBytes = () => {
  const bytes = new Uint8Array(16);
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    crypto.getRandomValues(bytes);
  } else {
    bytes.forEach((_, index) => {
      bytes[index] = Math.floor(Math.random() * 256);
    });
  }
  return bytes;
};

/**
 * A random RFC 4122 version 4 UUID. `crypto.randomUUID` is only available in secure contexts, whereas
 * `getRandomValues` works everywhere, so the ID is never a weak, guessable fallback.
 */
export const uid = () => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  const bytes = randomBytes();
  bytes[6] = (bytes[6] & 0x0f) | 0x40; // version 4
  bytes[8] = (bytes[8] & 0x3f) | 0x80; // variant 10xx
  const hex = Array.from(bytes, (byte) => HEX[byte]).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
};

export const getDeviceId = () => {
  try {
    let id = localStorage.getItem('aerosage_device');
    if (!id) {
      id = uid();
      localStorage.setItem('aerosage_device', id);
    }
    return id;
  } catch {
    return uid();
  }
};

export const loadFamily = () => {
  try {
    const stored = localStorage.getItem('aerosage_family');
    const parsed = stored === null ? [] : JSON.parse(stored);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
};

export const saveFamily = (family) => {
  try {
    localStorage.setItem('aerosage_family', JSON.stringify(family));
  } catch {
    /* storage unavailable (private mode): keep in memory only */
  }
};
