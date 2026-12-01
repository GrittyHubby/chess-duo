// In-app QR scanner: BarcodeDetector where available (Android Chrome), jsQR fallback (iOS Safari).
// Users can also just point the phone's own camera app at the QR: it opens the join link.

export interface ScanHandle {
  stop(): void;
}

export async function startScan(video: HTMLVideoElement, onText: (t: string) => void, onError: (msg: string) => void): Promise<ScanHandle> {
  let stream: MediaStream | null = null;
  let raf = 0;
  let stopped = false;
  const stop = () => {
    stopped = true;
    cancelAnimationFrame(raf);
    stream?.getTracks().forEach((t) => t.stop());
    video.srcObject = null;
  };
  try {
    if (!navigator.mediaDevices?.getUserMedia) throw new Error('no-camera');
    stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' }, audio: false });
  } catch {
    onError('Camera not available. Use your camera app to scan the code, or type the room code.');
    return { stop };
  }
  video.srcObject = stream;
  video.setAttribute('playsinline', 'true');
  video.muted = true;
  await video.play().catch(() => {});

  const BD = (window as any).BarcodeDetector;
  let detector: any = null;
  if (BD) {
    try {
      const formats: string[] = await BD.getSupportedFormats?.();
      if (!formats || formats.includes('qr_code')) detector = new BD({ formats: ['qr_code'] });
    } catch {
      detector = null;
    }
  }
  let jsQR: typeof import('jsqr').default | null = null;
  if (!detector) jsQR = (await import('jsqr')).default;
  const canvas = document.createElement('canvas');
  const cx = canvas.getContext('2d', { willReadFrequently: true });
  let busy = false;
  let last = 0;

  const tick = async (now: number) => {
    if (stopped) return;
    raf = requestAnimationFrame(tick);
    if (busy || now - last < 120 || video.readyState < 2) return;
    last = now;
    busy = true;
    try {
      let text: string | null = null;
      if (detector) {
        const codes = await detector.detect(video);
        text = codes?.[0]?.rawValue ?? null;
      } else if (jsQR && cx) {
        const w = 480;
        const h = Math.round((video.videoHeight / video.videoWidth) * w) || 480;
        canvas.width = w;
        canvas.height = h;
        cx.drawImage(video, 0, 0, w, h);
        const img = cx.getImageData(0, 0, w, h);
        text = jsQR(img.data, w, h, { inversionAttempts: 'dontInvert' })?.data ?? null;
      }
      if (text && !stopped) {
        stop();
        onText(text);
      }
    } catch {
      /* keep scanning */
    } finally {
      busy = false;
    }
  };
  raf = requestAnimationFrame(tick);
  return { stop };
}

/** Pull a room code out of a scanned/pasted link or raw code. */
export function codeFromText(text: string): string | null {
  const m = text.match(/[#&?]join=([A-Za-z0-9]{4,8})/);
  if (m) return m[1].toUpperCase();
  const raw = text.trim().toUpperCase();
  return /^[A-Z0-9]{4,8}$/.test(raw) ? raw : null;
}
