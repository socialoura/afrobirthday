// Server-only: never expose the converter response, CDN ticket or API key.
const API_HOST = "spotify-mp3-converter-downloader.p.rapidapi.com";
const CDN_ORIGIN = "https://cdn-spotify-inter.zm.io.vn";
const MAX_BYTES = 30 * 1024 * 1024;
// One budget for conversion, download and storage PUT, concurrent with voiceover.
export const SPOTIFY_BUDGET_MS = 18_000;

function trackId(link: string): string {
  const url = new URL(link);
  const id = /^\/(?:intl-[a-z]{2}\/)?track\/([A-Za-z0-9]{22})\/?$/.exec(url.pathname)?.[1];
  if (link.length > 2048 || url.origin !== "https://open.spotify.com" || url.username || url.password || !id) throw Error("Invalid Spotify track");
  return id;
}

async function boundedBody(response: Response, limit: number): Promise<Buffer> {
  const reader = response.body?.getReader();
  if (!reader) throw Error("Missing body");
  const parts: Uint8Array[] = [];
  let size = 0;
  try {
    if (response.status !== 200 || Number(response.headers.get("content-length")) > limit) throw Error("Invalid response");
    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) throw Error("Response too large");
      parts.push(value);
    }
    return Buffer.concat(parts, size);
  } catch (err) {
    void reader.cancel().catch(() => {});
    throw err;
  } finally { reader.releaseLock(); }
}

// Walk complete Layer III frames (including VBR); an ID3 tag or MP3 MIME type
// alone proves nothing. Compare playback time, not a guessed constant bitrate.
const MPEG1_KBPS = [0,32,40,48,56,64,80,96,112,128,160,192,224,256,320];
const MPEG2_KBPS = [0,8,16,24,32,40,48,56,64,80,96,112,128,144,160];
function mp3DurationMs(bytes: Buffer): number {
  let offset = 0, end = bytes.length, duration = 0;
  if (bytes.toString("ascii", 0, 3) === "ID3") {
    if (end < 10 || bytes.subarray(6,10).some(b => b >= 128)) throw Error("Invalid ID3");
    offset = 10 + bytes.subarray(6,10).reduce((n,b) => n * 128 + b, 0);
    if (bytes[3] === 4 && (bytes[5] & 16)) offset += 10;
  }
  if (end >= 128 && bytes.toString("ascii", end-128, end-125) === "TAG") end -= 128;
  const rates = [44100,48000,32000];
  while (offset < end) {
    const h = bytes.readUInt32BE(offset);
    const version = (h >>> 19) & 3, layer = (h >>> 17) & 3;
    const kbps = (version === 3 ? MPEG1_KBPS : MPEG2_KBPS)[(h >>> 12) & 15];
    const rate = rates[(h >>> 10) & 3] / (version === 3 ? 1 : version === 2 ? 2 : 4);
    if ((h >>> 21) !== 0x7ff || version === 1 || layer !== 1 || !kbps || !rate) throw Error("Invalid MPEG frame");
    offset += Math.floor((version === 3 ? 144000 : 72000) * kbps / rate) + ((h >>> 9) & 1);
    duration += (version === 3 ? 1152000 : 576000) / rate;
  }
  if (offset !== end || duration <= 0) throw Error("Incomplete MP3");
  return Math.round(duration);
}

/** Provider-only probe: no DB, storage or notification side effects. */
export async function downloadSpotifyAudio(link: string, signal = AbortSignal.timeout(SPOTIFY_BUDGET_MS)) {
  try {
    const id = trackId(link);
    const key = process.env.RAPIDAPI_KEY;
    if (!key) throw Error("Missing key");
    const options = { signal, redirect: "error", cache: "no-store" } as const;
    const metadata = await fetch(`https://${API_HOST}/s/a/track`, {
      ...options, method: "POST", headers: { "Content-Type": "application/json", "X-RapidAPI-Key": key, "X-RapidAPI-Host": API_HOST },
      body: JSON.stringify({ url: `https://open.spotify.com/track/${id}` }),
    });
    const { code, data } = JSON.parse((await boundedBody(metadata, 64 * 1024)).toString("utf8"));
    if (code !== 200 || data?.id !== id || data.download?.extension !== "mp3" || !Number.isSafeInteger(data.durationMs) || data.durationMs <= 0) throw Error("Invalid metadata");
    const url = new URL(data.download.url);
    if (url.origin !== CDN_ORIGIN || url.username || url.password) throw Error("Invalid CDN");
    // Do not forward API credentials or provider-supplied headers to the CDN.
    const bytes = await boundedBody(await fetch(url, options), MAX_BYTES);
    const durationMs = mp3DurationMs(bytes);
    if (Math.abs(durationMs - data.durationMs) > Math.min(3000, data.durationMs * 0.05)) throw Error("Duration mismatch");
    return { bytes, durationMs };
  } catch {
    // Neither native fetch errors nor malformed provider data may reach logs.
    throw Error("Spotify audio unavailable");
  }
}
