// Captures visible preview iframes directly from the browser's current tab via getDisplayMedia.
// Works for cross-origin pages, WebGL maps, and live interactive state without scope-bridge.js.

function waitFrames(ms = 120) {
  return new Promise<void>((resolve) => {
    requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        window.setTimeout(resolve, ms);
      });
    });
  });
}

export async function captureFramesFromTab(
  targets: Map<string, HTMLIFrameElement>,
): Promise<Map<string, string>> {
  const mediaDevices = navigator.mediaDevices;
  if (!mediaDevices || typeof mediaDevices.getDisplayMedia !== "function") {
    throw new Error("このブラウザはタブの直接スクリーンショットに対応していません。");
  }

  let stream: MediaStream;
  try {
    stream = await mediaDevices.getDisplayMedia({
      video: { displaySurface: "browser" },
      audio: false,
      preferCurrentTab: true,
      selfBrowserSurface: "include",
      surfaceSwitching: "exclude",
    } as DisplayMediaStreamOptions);
  } catch (err) {
    if (err instanceof DOMException && err.name === "NotAllowedError") {
      throw new Error("画面キャプチャがキャンセルされました。");
    }
    throw new Error("画面キャプチャを開始できませんでした。");
  }

  const root = document.documentElement;
  root.classList.add("scope-tab-capturing");
  const video = document.createElement("video");
  video.muted = true;
  video.playsInline = true;
  video.srcObject = stream;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadedmetadata = () => resolve();
      video.onerror = () => reject(new Error("キャプチャ映像の読み込みに失敗しました。"));
    });
    await video.play();
    // Wait for Chrome's compositor to render the tab without the export dialog or overlay marks.
    await waitFrames(140);

    const vw = video.videoWidth;
    const vh = video.videoHeight;
    if (!vw || !vh) throw new Error("キャプチャ映像のサイズを取得できませんでした。");

    const full = document.createElement("canvas");
    full.width = vw;
    full.height = vh;
    const fullCtx = full.getContext("2d");
    if (!fullCtx) throw new Error("キャプチャ用キャンバスを作成できませんでした。");
    fullCtx.drawImage(video, 0, 0, vw, vh);

    const scaleX = vw / window.innerWidth;
    const scaleY = vh / window.innerHeight;
    const result = new Map<string, string>();

    for (const [id, frame] of targets.entries()) {
      const boxEl = frame.closest<HTMLElement>(".preview-window") ?? frame;
      const rect = boxEl.getBoundingClientRect();
      const left = Math.max(0, Math.min(window.innerWidth, rect.left));
      const top = Math.max(0, Math.min(window.innerHeight, rect.top));
      const right = Math.max(0, Math.min(window.innerWidth, rect.right));
      const bottom = Math.max(0, Math.min(window.innerHeight, rect.bottom));
      const width = right - left;
      const height = bottom - top;
      if (width < 4 || height < 4) continue;

      const sx = Math.round(left * scaleX);
      const sy = Math.round(top * scaleY);
      const sw = Math.max(1, Math.min(vw - sx, Math.round(width * scaleX)));
      const sh = Math.max(1, Math.min(vh - sy, Math.round(height * scaleY)));

      const fullW = Math.max(sw, Math.round(rect.width * scaleX));
      const fullH = Math.max(sh, Math.round(rect.height * scaleY));
      const dx = Math.max(0, Math.round((left - rect.left) * scaleX));
      const dy = Math.max(0, Math.round((top - rect.top) * scaleY));

      const crop = document.createElement("canvas");
      crop.width = fullW;
      crop.height = fullH;
      const cropCtx = crop.getContext("2d");
      if (!cropCtx) continue;
      if (fullW !== sw || fullH !== sh) {
        cropCtx.fillStyle = "#f4f4f6";
        cropCtx.fillRect(0, 0, fullW, fullH);
      }
      cropCtx.drawImage(full, sx, sy, sw, sh, dx, dy, sw, sh);
      result.set(id, crop.toDataURL("image/png"));
    }

    if (!result.size) {
      throw new Error(
        "画面に表示中のプレビューが見つかりませんでした。対象の候補が見える状態で再度お試しください。",
      );
    }
    return result;
  } finally {
    root.classList.remove("scope-tab-capturing");
    video.srcObject = null;
    for (const track of stream.getTracks()) track.stop();
  }
}
