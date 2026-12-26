import { useCallback, useEffect, useRef, useState } from "react";
import {
  ChevronLeft,
  ChevronRight,
  Expand,
  LoaderCircle,
  Play,
  RefreshCw,
  VideoOff,
  X,
} from "lucide-react";
import { api, cameraPlaylist, type CameraList } from "@/lib/crm/api";

type State = "loading" | "live" | "offline" | "paused" | "unsupported";

function Player({
  channel,
  report,
}: {
  channel: number;
  report: (channel: number, live: boolean) => void;
}) {
  const video = useRef<HTMLVideoElement>(null);
  const [state, setState] = useState<State>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const el = video.current!;
    let disposed = false;
    let destroy = () => {};
    let lastFrame = performance.now();
    let lastTime = -1;
    let current: State = "loading";
    const update = (next: State) => {
      if (disposed || current === next) return;
      current = next;
      setState(next);
      report(channel, next === "live");
    };
    setState("loading");
    const fail = () => update("offline");
    const play = () =>
      el.play().catch((error) => {
        if (error.name === "NotAllowedError") update("paused");
        else if (error.name !== "AbortError") fail();
      });
    const onFrame = () => {
      if (el.paused || el.readyState < 2 || el.currentTime === lastTime) return;
      lastTime = el.currentTime;
      lastFrame = performance.now();
      update("live");
    };
    el.muted = true;
    el.addEventListener("timeupdate", onFrame);
    el.addEventListener("error", fail);
    el.addEventListener("canplay", play);
    const src = cameraPlaylist(channel);
    if (!("MediaSource" in window) && el.canPlayType("application/vnd.apple.mpegurl")) {
      el.src = src;
    } else {
      void import("hls.js")
        .then(({ default: Hls }) => {
          if (disposed) return;
          if (!Hls.isSupported()) {
            if (el.canPlayType("application/vnd.apple.mpegurl")) el.src = src;
            else update("unsupported");
            return;
          }
          const hls = new Hls({
            lowLatencyMode: false,
            liveSyncDurationCount: 2,
            liveMaxLatencyDurationCount: 5,
            maxBufferLength: 5,
            backBufferLength: 0,
            enableWorker: true,
          });
          destroy = () => hls.destroy();
          hls.on(Hls.Events.ERROR, (_, data) => {
            if (data.fatal) fail();
          });
          hls.loadSource(src);
          hls.attachMedia(el);
        })
        .catch(fail);
    }
    const watch = window.setInterval(() => {
      const silent = performance.now() - lastFrame;
      if (current === "live" && silent > 3500) fail();
      if (current === "loading" && silent > 5000 && el.readyState >= 2 && el.paused)
        update("paused");
      if (current === "loading" && silent > 16000) fail();
      if (current === "offline" && silent > 20000) setAttempt((a) => a + 1);
    }, 1000);
    return () => {
      disposed = true;
      window.clearInterval(watch);
      el.removeEventListener("timeupdate", onFrame);
      el.removeEventListener("error", fail);
      el.removeEventListener("canplay", play);
      destroy();
      el.pause();
      el.removeAttribute("src");
      el.load();
      report(channel, false);
    };
  }, [channel, attempt, report]);

  return (
    <>
      <video
        ref={video}
        autoPlay
        muted
        playsInline
        disablePictureInPicture
        aria-label={"Камера " + channel}
        className="absolute inset-0 h-full w-full object-contain"
      />
      {state === "live" ? (
        <span className="pointer-events-none absolute right-2 top-2 flex items-center gap-1.5 rounded bg-black/70 px-2 py-1 text-[11px] font-medium text-white">
          <span className="size-1.5 rounded-full bg-emerald-400" />В эфире
        </span>
      ) : (
        <div className="absolute inset-0 flex items-center justify-center gap-2 bg-slate-950 text-xs text-slate-200 sm:text-sm">
          {state === "loading" ? (
            <>
              <LoaderCircle className="size-4 animate-spin" />
              Подключение…
            </>
          ) : state === "paused" ? (
            <button
              type="button"
              className="relative z-10 flex items-center gap-2 p-3"
              onClick={() => void video.current?.play().catch(() => setAttempt((n) => n + 1))}
            >
              <Play className="size-4" />
              Смотреть
            </button>
          ) : (
            <>
              <VideoOff className="size-4" />
              {state === "unsupported" ? "Обновите браузер" : "Нет сигнала"}
            </>
          )}
        </div>
      )}
    </>
  );
}

function Viewer({
  channels,
  index,
  change,
  close,
  visible,
}: {
  channels: number[];
  index: number;
  change: (n: number) => void;
  close: () => void;
  visible: boolean;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const step = (by: number) => change((index + by + channels.length) % channels.length);
  const channel = channels[index]!;
  useEffect(() => {
    const el = dialog.current!;
    el.showModal();
    return () => el.close();
  }, []);
  return (
    <dialog
      ref={dialog}
      aria-label={"Камера " + channel}
      onCancel={close}
      onKeyDown={(e) => {
        if (e.key === "ArrowLeft") step(-1);
        if (e.key === "ArrowRight") step(1);
      }}
      className="fixed inset-0 m-0 h-dvh max-h-none w-screen max-w-none bg-black p-0 text-white backdrop:bg-black"
    >
      <div className="flex h-full flex-col">
        <div className="flex shrink-0 items-center justify-between gap-2 bg-slate-950 px-3 py-1">
          <h2 className="ml-1 text-lg font-semibold">Камера {channel}</h2>
          <div className="flex items-center gap-2">
            <button
              type="button"
              className="rounded-lg p-3 hover:bg-white/15"
              aria-label="Предыдущая камера"
              onClick={() => step(-1)}
            >
              <ChevronLeft className="size-5" />
            </button>
            <span className="tabular-nums text-slate-300">
              {index + 1} / {channels.length}
            </span>
            <button
              type="button"
              className="rounded-lg p-3 hover:bg-white/15"
              aria-label="Следующая камера"
              onClick={() => step(1)}
            >
              <ChevronRight className="size-5" />
            </button>
            <button
              type="button"
              className="rounded-lg p-3 hover:bg-white/15"
              aria-label="Закрыть"
              onClick={close}
            >
              <X className="size-5" />
            </button>
          </div>
        </div>
        <div className="relative min-h-0 flex-1">
          {visible && <Player key={channel} channel={channel} report={ignore} />}
        </div>
      </div>
    </dialog>
  );
}
const ignore = () => {};

export function AdminCameras() {
  const [list, setList] = useState<CameraList>();
  const [failed, setFailed] = useState(false);
  const [reload, setReload] = useState(0);
  const [live, setLive] = useState<Record<number, boolean>>({});
  const [selected, setSelected] = useState<number | null>(null);
  const [visible, setVisible] = useState(true);
  const report = useCallback((id: number, playing: boolean) => {
    setLive((old) => (!!old[id] === playing ? old : { ...old, [id]: playing }));
  }, []);
  useEffect(() => {
    const update = () => setVisible(!document.hidden);
    update();
    document.addEventListener("visibilitychange", update);
    return () => document.removeEventListener("visibilitychange", update);
  }, []);
  useEffect(() => {
    let active = true;
    setFailed(false);
    setList(undefined);
    api.cameras().then(
      (res) => {
        if (active) setList(res);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, [reload]);

  return (
    <main className="min-h-0 min-w-0 flex-1 overflow-y-auto px-3 py-4 md:px-6 md:pt-5">
      <div className="mb-4 flex flex-wrap items-center gap-3">
        <h1 className="text-2xl font-bold tracking-tight md:text-3xl">Камеры</h1>
        {list?.status === "configured" && (
          <span className="text-xs tabular-nums text-muted-foreground md:text-sm" role="status">
            В эфире {Object.values(live).filter(Boolean).length} из {list.channels.length}
          </span>
        )}
        <button
          type="button"
          onClick={() => setReload((n) => n + 1)}
          aria-label="Обновить камеры"
          className="ml-auto flex min-h-11 min-w-11 items-center justify-center gap-2 rounded-lg border border-border px-3 font-medium hover:bg-crm-soft"
        >
          <RefreshCw className="size-4" />
          <span className="hidden sm:inline">Обновить</span>
        </button>
      </div>
      {list?.status !== "configured" ? (
        <div
          role="status"
          className="grid min-h-56 place-content-center justify-items-center gap-3 rounded-xl border border-border bg-crm-surface p-6 text-center"
        >
          {list || failed ? (
            <VideoOff className="size-7 text-muted-foreground" />
          ) : (
            <LoaderCircle className="size-6 animate-spin" />
          )}
          <p className="font-medium">
            {failed
              ? "Не удалось загрузить камеры. Попробуйте обновить."
              : list?.status === "rejected"
                ? "Регистратор отклонил доступ. Проверьте учётную запись для просмотра."
                : list
                  ? "Регистратор ещё не подключён к CRM"
                  : "Загружаем камеры…"}
          </p>
        </div>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:gap-3 lg:grid-cols-12">
            {list.channels.map((channel, i) => (
              <div
                key={channel}
                className={
                  "relative aspect-video overflow-hidden rounded-lg bg-slate-950 text-white " +
                  (i === 0 ? "col-span-2 lg:col-span-4" : i < 3 ? "lg:col-span-4" : "lg:col-span-3")
                }
              >
                {visible && selected === null && <Player report={report} channel={channel} />}
                <button
                  type="button"
                  aria-label={"Развернуть камеру " + channel}
                  onClick={() => setSelected(i)}
                  className="group absolute inset-0 flex w-full items-end justify-between bg-linear-to-t from-black/80 from-0% to-transparent to-35% px-3 pb-2 text-xs font-medium focus-visible:outline-2 focus-visible:-outline-offset-2 focus-visible:outline-white sm:text-sm"
                >
                  Камера {channel}
                  <Expand className="size-4 motion-safe:transition-transform group-hover:scale-110" />
                </button>
              </div>
            ))}
          </div>
          {selected !== null && (
            <Viewer
              visible={visible}
              channels={list.channels}
              index={selected}
              change={setSelected}
              close={() => setSelected(null)}
            />
          )}
        </>
      )}
    </main>
  );
}
