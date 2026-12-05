const CROCKFORD_ALPHABET = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";

function readRandomBytes(length: number): Uint8Array {
  const cryptoApi = globalThis.crypto;
  if (!cryptoApi || typeof cryptoApi.getRandomValues !== "function") {
    throw new Error("Web Crypto API getRandomValues is not available in this runtime");
  }
  const bytes = new Uint8Array(length);
  cryptoApi.getRandomValues(bytes);
  return bytes;
}

export const generateCredentialCode = (): string => {
  const bytes = readRandomBytes(8);
  let chars = "";
  for (let i = 0; i < 8; i += 1) {
    chars += CROCKFORD_ALPHABET[bytes[i] % CROCKFORD_ALPHABET.length];
  }
  return `CERT-${chars.slice(0, 4)}-${chars.slice(4, 8)}`;
};
