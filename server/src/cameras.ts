import { existsSync, mkdtempSync, readFileSync, rmSync, statSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";

export const channels = [1, 2, 3, 4, 5, 7, 9] as const;
const configDir = join(homedir(), ".config", "aquarius");
const mediaRoot = process.platform === "linux" ? "/dev/shm" : tmpdir();

export function cameraStatus() {
  if (!existsSync(join(configDir, "cameras.json"))) return "unconfigured";
  if (existsSync(join(configDir, "cameras.rejected"))) return "rejected";
  return "configured";
}

type Feed = { dir: string; lastRequest: number };
const feeds = new Map<number, Feed>();
const retryAfter = new Map<number, number>();

// Only the authenticated playlist endpoint can start a worker. All viewers
// of a given camera share the same encoder and private rolling buffer.
function start(channel: number) {
  const dir = mkdtempSync(join(mediaRoot, "aquarius-hls-"));
  try {
    const child = Bun.spawn(
      [
        process.env.CAMERA_PYTHON ?? "python3",
        "-I",
        join(import.meta.dir, "../camera/stream.py"),
        String(channel),
        dir,
      ],
      {
        env: { HOME: homedir(), PATH: process.env.PATH },
        stdin: "ignore",
        stdout: "ignore",
        stderr: "ignore",
      },
    );
    const started = Date.now();
    const feed = { dir, lastRequest: started };
    feeds.set(channel, feed);
    const timer = setInterval(() => {
      const now = Date.now();
      const lastWrite =
        statSync(join(dir, "index.m3u8"), { throwIfNoEntry: false })?.mtimeMs ?? started;
      if (now - feed.lastRequest > 18_000 || now - lastWrite > 25_000) child.kill("SIGKILL");
    }, 3000);
    void child.exited.then((code) => {
      clearInterval(timer);
      feeds.delete(channel);
      if (code !== 0 && Date.now() - feed.lastRequest < 18_000)
        retryAfter.set(channel, Date.now() + 12_000);
      rmSync(dir, { recursive: true, force: true });
    });
    return feed;
  } catch {
    rmSync(dir, { recursive: true, force: true });
    return undefined;
  }
}

export async function cameraMedia(channel: string, file: string, signal: AbortSignal) {
  const id = channels.find((n) => String(n) === channel);
  const playlist = file === "index.m3u8";
  if (!id || (!playlist && !/^seg[0-9]{10}\.ts$/.test(file)))
    return new Response(null, { status: 404 });
  const unavailable = () => new Response(null, { status: 503, headers: { "Retry-After": "12" } });
  if (cameraStatus() !== "configured") return unavailable();
  let feed = feeds.get(id);
  if (!feed && playlist && Date.now() >= (retryAfter.get(id) ?? 0)) feed = start(id);
  if (!feed) return unavailable();
  const path = join(feed.dir, file);
  if (playlist) {
    feed.lastRequest = Date.now();
    const deadline = Date.now() + 8100;
    while (!signal.aborted && Date.now() < deadline && feeds.get(id) === feed) {
      const stat = statSync(path, { throwIfNoEntry: false });
      if (stat && Date.now() - stat.mtimeMs < 4500) {
        const text = readFileSync(path, "utf8");
        if (text.split("#EXTINF:").length >= 3) {
          return new Response(text, {
            headers: { "Content-Type": "application/vnd.apple.mpegurl" },
          });
        }
      }
      await Bun.sleep(125);
    }
    return unavailable();
  }
  try {
    const data = readFileSync(path);
    return new Response(data, { headers: { "Content-Type": "video/mp2t" } });
  } catch {
    return new Response(null, { status: 404 });
  }
}
