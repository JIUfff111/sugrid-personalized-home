import { deriveAdminHash } from "./admin-credential";

self.onmessage = async ({ data }: MessageEvent<Uint8Array>) => {
  try {
    self.postMessage(await deriveAdminHash(data));
  } catch {
    self.postMessage(null);
  } finally {
    data.fill(0);
  }
};
