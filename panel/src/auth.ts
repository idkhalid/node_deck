/**
 * Constant-time string comparison to prevent timing side-channel attacks on Bearer tokens.
 */
export function constantTimeEqual(a: string, b: string): boolean {
  const enc = new TextEncoder();
  const bufA = enc.encode(a);
  const bufB = enc.encode(b);
  if (bufA.byteLength !== bufB.byteLength) {
    return false;
  }
  let diff = 0;
  for (let i = 0; i < bufA.byteLength; i++) {
    diff |= bufA[i] ^ bufB[i];
  }
  return diff === 0;
}

/**
 * Extracts and verifies a Bearer token from the Authorization header.
 */
export function verifyBearerToken(request: Request, expectedSecret: string | undefined): boolean {
  if (!expectedSecret) {
    return false;
  }
  const auth = request.headers.get("Authorization") ?? "";
  if (!auth.startsWith("Bearer ")) {
    return false;
  }
  const token = auth.slice(7);
  return constantTimeEqual(token, expectedSecret);
}
