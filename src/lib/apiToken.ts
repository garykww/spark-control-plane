/* The dashboard token lives in this browser only. It is never written to the
 * repo, an env file, or a server response. */
const STORAGE_KEY = 'spark-control-plane:api-token';

function storedToken(): string {
  try {
    return localStorage.getItem(STORAGE_KEY) ?? '';
  } catch {
    return '';
  }
}

let current = storedToken();

export function readApiToken(): string {
  return current;
}

export function writeApiToken(token: string): void {
  current = token;
  try {
    if (token) localStorage.setItem(STORAGE_KEY, token);
    else localStorage.removeItem(STORAGE_KEY);
  } catch {
    /* Private mode can refuse storage. This tab still uses the in-memory value. */
  }
}
