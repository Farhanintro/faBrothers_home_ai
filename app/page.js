'use client';

import { useEffect, useRef, useState, useCallback } from 'react';

const ZONE_SETTINGS = {
  gate: {
    name: 'Gate Area',
    color: 'rgba(239, 68, 68, 0.25)',
    borderColor: '#ef4444',
    triggerTimeMs: 30000, // 30 seconds
    repeatIntervalMs: 10000, // 10 seconds
  },
  bike: {
    name: 'Bike Area',
    color: 'rgba(59, 130, 246, 0.25)',
    borderColor: '#3b82f6',
    triggerTimeMs: 20000, // 20 seconds
    repeatIntervalMs: 10000, // 10 seconds
  },
};

const GRACE_PERIOD_MS = 2000;

export default function CameraPage() {
  const videoRef = useRef(null);
  const canvasRef = useRef(null);
  const modelRef = useRef(null);
  const animationFrameId = useRef(null);

  const [isCameraActive, setIsCameraActive] = useState(false);
  const [modelLoaded, setModelLoaded] = useState(false);
  const [modelStatusText, setModelStatusText] = useState('Loading YOLO...');
  const [alertLogs, setAlertLogs] = useState([]);

  // Interactive drawing states
  const [drawingMode, setDrawingMode] = useState(null);
  const [zones, setZones] = useState({ gate: null, bike: null });
  const zonesRef = useRef({ gate: null, bike: null });
  const isDragging = useRef(false);
  const dragStart = useRef(null);
  const dragCurrent = useRef(null);

  // Background detections cache & WASM mutex lock
  const latestBoxesRef = useRef([]);
  const isInferencingRef = useRef(false);

  const [zoneStatus, setZoneStatus] = useState({
    gate: { present: false, seconds: 0 },
    bike: { present: false, seconds: 0 },
  });

  const trackingState = useRef({
    gate: { firstSeen: null, lastSeen: null, lastAlertSent: null },
    bike: { firstSeen: null, lastSeen: null, lastAlertSent: null },
  });
  const lastUiUpdate = useRef(0);

  useEffect(() => {
    zonesRef.current = zones;
  }, [zones]);

  // Clean Telegram Alert Dispatcher
  const triggerTelegramAlert = useCallback(async (zoneKey, durationSeconds) => {
    const zoneConfig = ZONE_SETTINGS[zoneKey];
    let imageBase64 = null;

    if (videoRef.current && videoRef.current.readyState >= 2) {
      try {
        const cleanCanvas = document.createElement('canvas');
        cleanCanvas.width = videoRef.current.videoWidth || 1280;
        cleanCanvas.height = videoRef.current.videoHeight || 720;
        const cleanCtx = cleanCanvas.getContext('2d');
        cleanCtx.drawImage(videoRef.current, 0, 0, cleanCanvas.width, cleanCanvas.height);
        imageBase64 = cleanCanvas.toDataURL('image/jpeg', 0.85);
      } catch (err) {
        console.error('Snapshot capture error:', err);
      }
    }

    const timestamp = new Date().toLocaleTimeString();
    setAlertLogs((prev) => [
      `[${timestamp}] 📸 Alert Sent: Person in ${zoneConfig.name} (${durationSeconds}s)`,
      ...prev.slice(0, 9),
    ]);

    try {
      await fetch('/api/alert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          zoneName: zoneConfig.name,
          durationSeconds,
          imageBase64,
        }),
      });
    } catch (err) {
      console.error('Failed to trigger alert:', err);
    }
  }, []);

  // 1. Initialize Webcam Feed (Resilient fallback constraints)
  useEffect(() => {
    let stream = null;
    let isMounted = true;

    async function initCamera() {
      try {
        stream = await navigator.mediaDevices.getUserMedia({
          video: {
            width: { ideal: 1280 },
            height: { ideal: 720 },
          },
          audio: false,
        });

        if (videoRef.current && isMounted) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
          setIsCameraActive(true);
        }
      } catch (err) {
        console.error('Camera initialization error:', err);
        // Fallback to default constraints if custom resolution fails
        try {
          stream = await navigator.mediaDevices.getUserMedia({ video: true, audio: false });
          if (videoRef.current && isMounted) {
            videoRef.current.srcObject = stream;
            await videoRef.current.play();
            setIsCameraActive(true);
          }
        } catch (fallbackErr) {
          console.error('Camera fallback failed:', fallbackErr);
        }
      }
    }

    initCamera();

    return () => {
      isMounted = false;
      if (stream) stream.getTracks().forEach((track) => track.stop());
    };
  }, []);

  // 2. Initialize YOLO Model in Parallel
  useEffect(() => {
    let isMounted = true;

    async function initModel() {
      try {
        const { YOLO } = await import('@ultralytics/yolo');
        const yolo = await YOLO.load('/models/yolo26n.onnx');
        if (isMounted) {
          modelRef.current = yolo;
          setModelLoaded(true);
          setModelStatusText('YOLO (yolo26n.onnx) Active');
        }
      } catch (err) {
        console.error('Model load error:', err);
        if (isMounted) {
          setModelStatusText('Model Load Failed');
        }
      }
    }

    initModel();

    return () => {
      isMounted = false;
    };
  }, []);

  // 3. High-Speed 60 FPS Visual Render Loop
  useEffect(() => {
    if (!isCameraActive) return;

    const renderLoop = () => {
      const video = videoRef.current;
      const canvas = canvasRef.current;

      if (video && canvas && video.readyState >= 2) {
        const ctx = canvas.getContext('2d');

        if (canvas.width !== video.videoWidth || canvas.height !== video.videoHeight) {
          canvas.width = video.videoWidth || 1280;
          canvas.height = video.videoHeight || 720;
        }

        ctx.drawImage(video, 0, 0, canvas.width, canvas.height);

        // Draw user-drawn zones
        ['gate', 'bike'].forEach((zoneKey) => {
          const zoneCoords = zonesRef.current[zoneKey];
          const config = ZONE_SETTINGS[zoneKey];

          if (zoneCoords) {
            const x = zoneCoords.xMinRatio * canvas.width;
            const y = zoneCoords.yMinRatio * canvas.height;
            const w = (zoneCoords.xMaxRatio - zoneCoords.xMinRatio) * canvas.width;
            const h = (zoneCoords.yMaxRatio - zoneCoords.yMinRatio) * canvas.height;

            ctx.fillStyle = config.color;
            ctx.fillRect(x, y, w, h);
            ctx.strokeStyle = config.borderColor;
            ctx.lineWidth = 3;
            ctx.strokeRect(x, y, w, h);

            ctx.fillStyle = config.borderColor;
            ctx.font = 'bold 16px sans-serif';
            ctx.fillText(config.name, x + 10, y + 26);
          }
        });

        // Draw active drag outline
        if (isDragging.current && dragStart.current && dragCurrent.current) {
          const x = Math.min(dragStart.current.x, dragCurrent.current.x) * canvas.width;
          const y = Math.min(dragStart.current.y, dragCurrent.current.y) * canvas.height;
          const w = Math.abs(dragCurrent.current.x - dragStart.current.x) * canvas.width;
          const h = Math.abs(dragCurrent.current.y - dragStart.current.y) * canvas.height;

          ctx.setLineDash([6, 6]);
          ctx.strokeStyle = '#facc15';
          ctx.lineWidth = 2;
          ctx.strokeRect(x, y, w, h);
          ctx.setLineDash([]);
        }

        // Draw bounding boxes for all recognized objects
        const boxes = latestBoxesRef.current;
        boxes.forEach((box) => {
          const className = box.name || box.class || 'object';
          const isPerson = className === 'person';

          const x1 = box.x1Ratio * canvas.width;
          const y1 = box.y1Ratio * canvas.height;
          const w = (box.x2Ratio - box.x1Ratio) * canvas.width;
          const h = (box.y2Ratio - box.y1Ratio) * canvas.height;

          const strokeColor = isPerson ? '#22c55e' : '#38bdf8';
          const confidence = Math.round(box.conf * 100);

          ctx.strokeStyle = strokeColor;
          ctx.lineWidth = isPerson ? 3 : 2;
          ctx.strokeRect(x1, y1, w, h);

          const label = `${className.toUpperCase()} ${confidence}%`;
          ctx.font = 'bold 13px sans-serif';
          const textWidth = ctx.measureText(label).width;

          ctx.fillStyle = strokeColor;
          ctx.fillRect(x1, y1 > 20 ? y1 - 20 : y1, textWidth + 8, 20);

          ctx.fillStyle = '#0f172a';
          ctx.fillText(label, x1 + 4, y1 > 20 ? y1 - 5 : y1 + 15);
        });
      }

      animationFrameId.current = requestAnimationFrame(renderLoop);
    };

    animationFrameId.current = requestAnimationFrame(renderLoop);
    return () => {
      if (animationFrameId.current) cancelAnimationFrame(animationFrameId.current);
    };
  }, [isCameraActive]);

  // 4. Background AI Worker with Dedicated 640px Inference Buffer
  useEffect(() => {
    if (!isCameraActive || !modelLoaded) return;
    let isActive = true;

    const inferCanvas = document.createElement('canvas');
    inferCanvas.width = 640;
    inferCanvas.height = 360;
    const inferCtx = inferCanvas.getContext('2d', { willReadFrequently: true });

    const inferenceLoop = async () => {
      while (isActive) {
        const video = videoRef.current;

        if (video && video.readyState >= 2 && modelRef.current && !isInferencingRef.current) {
          isInferencingRef.current = true;
          try {
            inferCtx.drawImage(video, 0, 0, 640, 360);

            const results = await modelRef.current.predict(inferCanvas, { conf: 0.22, iou: 0.45 });
            const rawBoxes = results?.boxes || (Array.isArray(results) ? results : []);

            const normalizedBoxes = [];
            const personsInZones = { gate: false, bike: false };
            const now = Date.now();

            rawBoxes.forEach((box) => {
              const className = box.name || box.class || 'object';
              const rawX1 = box.x1 ?? box.x;
              const rawY1 = box.y1 ?? box.y;
              const rawX2 = box.x2 ?? box.x + box.width;
              const rawY2 = box.y2 ?? box.y + box.height;

              const x1Ratio = rawX1 / 640;
              const y1Ratio = rawY1 / 360;
              const x2Ratio = rawX2 / 640;
              const y2Ratio = rawY2 / 360;
              const conf = box.conf || box.confidence || 0;

              normalizedBoxes.push({
                name: className,
                x1Ratio,
                y1Ratio,
                x2Ratio,
                y2Ratio,
                conf,
              });

              if (className === 'person') {
                const centerX = (x1Ratio + x2Ratio) / 2;
                const centerY = (y1Ratio + y2Ratio) / 2;
                const feetY = y2Ratio;

                ['gate', 'bike'].forEach((zoneKey) => {
                  const zone = zonesRef.current[zoneKey];
                  if (zone) {
                    const isInside =
                      centerX >= zone.xMinRatio &&
                      centerX <= zone.xMaxRatio &&
                      ((centerY >= zone.yMinRatio && centerY <= zone.yMaxRatio) ||
                        (feetY >= zone.yMinRatio && feetY <= zone.yMaxRatio));

                    if (isInside) {
                      personsInZones[zoneKey] = true;
                    }
                  }
                });
              }
            });

            latestBoxesRef.current = normalizedBoxes;

            // Timer & Alert Logic (Person Only)
            const currentZoneData = { gate: { present: false, seconds: 0 }, bike: { present: false, seconds: 0 } };

            ['gate', 'bike'].forEach((zoneKey) => {
              const config = ZONE_SETTINGS[zoneKey];
              const state = trackingState.current[zoneKey];
              const hasZone = !!zonesRef.current[zoneKey];

              if (hasZone && personsInZones[zoneKey]) {
                if (!state.firstSeen) {
                  state.firstSeen = now;
                }
                state.lastSeen = now;

                const elapsedMs = now - state.firstSeen;
                const elapsedSec = Math.floor(elapsedMs / 1000);
                currentZoneData[zoneKey] = { present: true, seconds: elapsedSec };

                if (elapsedMs >= config.triggerTimeMs) {
                  if (!state.lastAlertSent || now - state.lastAlertSent >= config.repeatIntervalMs) {
                    triggerTelegramAlert(zoneKey, elapsedSec);
                    state.lastAlertSent = now;
                  }
                }
              } else {
                if (state.lastSeen && now - state.lastSeen < GRACE_PERIOD_MS) {
                  const elapsedMs = now - state.firstSeen;
                  const elapsedSec = Math.floor(elapsedMs / 1000);
                  currentZoneData[zoneKey] = { present: true, seconds: elapsedSec };
                } else {
                  state.firstSeen = null;
                  state.lastSeen = null;
                  state.lastAlertSent = null;
                  currentZoneData[zoneKey] = { present: false, seconds: 0 };
                }
              }
            });

            if (now - lastUiUpdate.current > 250) {
              setZoneStatus(currentZoneData);
              lastUiUpdate.current = now;
            }
          } catch (e) {
            console.error('Inference error:', e);
          } finally {
            isInferencingRef.current = false;
          }
        }

        await new Promise((resolve) => setTimeout(resolve, 30));
      }
    };

    inferenceLoop();

    return () => {
      isActive = false;
    };
  }, [isCameraActive, modelLoaded, triggerTelegramAlert]);

  // Mouse Handlers for Drawing Custom Zones
  const getCanvasCoords = (e) => {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: (e.clientX - rect.left) / rect.width,
      y: (e.clientY - rect.top) / rect.height,
    };
  };

  const handleMouseDown = (e) => {
    if (!drawingMode) return;
    isDragging.current = true;
    const coords = getCanvasCoords(e);
    dragStart.current = coords;
    dragCurrent.current = coords;
  };

  const handleMouseMove = (e) => {
    if (!isDragging.current || !drawingMode) return;
    dragCurrent.current = getCanvasCoords(e);
  };

  const handleMouseUp = () => {
    if (!isDragging.current || !drawingMode) return;
    isDragging.current = false;

    if (dragStart.current && dragCurrent.current) {
      const xMin = Math.min(dragStart.current.x, dragCurrent.current.x);
      const xMax = Math.max(dragStart.current.x, dragCurrent.current.x);
      const yMin = Math.min(dragStart.current.y, dragCurrent.current.y);
      const yMax = Math.max(dragStart.current.y, dragCurrent.current.y);

      if (xMax - xMin > 0.03 && yMax - yMin > 0.03) {
        setZones((prev) => ({
          ...prev,
          [drawingMode]: {
            xMinRatio: xMin,
            xMaxRatio: xMax,
            yMinRatio: yMin,
            yMaxRatio: yMax,
          },
        }));
      }
    }

    dragStart.current = null;
    dragCurrent.current = null;
    setDrawingMode(null);
  };

  return (
    <main className="min-h-screen bg-slate-950 text-white p-4 lg:p-6 font-sans">
      <div className="max-w-[1600px] mx-auto space-y-4">
        <header className="flex flex-wrap justify-between items-center border-b border-slate-800 pb-4 gap-4">
          <div>
            <h1 className="text-2xl font-bold text-slate-100">AI Surveillance Camera</h1>
            <p className="text-sm text-slate-400">
              Full Object Recognition &bull; Person-Only Zone Telegram Alerts
            </p>
          </div>
          <div className="flex items-center gap-3">
            <span
              className={`w-3.5 h-3.5 rounded-full ${
                modelLoaded ? 'bg-emerald-500 animate-pulse' : 'bg-amber-500'
              }`}
            />
            <span className="text-sm font-medium text-slate-300">{modelStatusText}</span>
          </div>
        </header>

        <div className="grid grid-cols-1 xl:grid-cols-4 gap-6">
          <div className="xl:col-span-3 bg-slate-900 rounded-2xl p-4 border border-slate-800 flex flex-col space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3 bg-slate-950 p-3 rounded-xl border border-slate-800">
              <div className="flex items-center gap-2">
                <span className="text-xs uppercase tracking-wider font-semibold text-slate-400 mr-1">
                  Draw Tools:
                </span>
                <button
                  onClick={() => setDrawingMode(drawingMode === 'gate' ? null : 'gate')}
                  className={`px-4 py-2 text-sm font-medium rounded-lg transition-all ${
                    drawingMode === 'gate'
                      ? 'bg-red-600 text-white ring-2 ring-red-400'
                      : 'bg-red-950/40 text-red-300 border border-red-800/60 hover:bg-red-900/60'
                  }`}
                >
                  {drawingMode === 'gate' ? 'Drawing Gate Area...' : 'Draw Gate Area'}
                </button>
                <button
                  onClick={() => setDrawingMode(drawingMode === 'bike' ? null : 'bike')}
                  className={`px-4 py-2 text-sm font-medium rounded-lg transition-all ${
                    drawingMode === 'bike'
                      ? 'bg-blue-600 text-white ring-2 ring-blue-400'
                      : 'bg-blue-950/40 text-blue-300 border border-blue-800/60 hover:bg-blue-900/60'
                  }`}
                >
                  {drawingMode === 'bike' ? 'Drawing Bike Area...' : 'Draw Bike Area'}
                </button>
              </div>

              <div className="flex items-center gap-2">
                <button
                  onClick={() => setZones((prev) => ({ ...prev, gate: null }))}
                  className="px-3 py-1.5 text-xs text-slate-400 hover:text-red-400 border border-slate-800 rounded-lg hover:border-red-900"
                >
                  Clear Gate
                </button>
                <button
                  onClick={() => setZones((prev) => ({ ...prev, bike: null }))}
                  className="px-3 py-1.5 text-xs text-slate-400 hover:text-blue-400 border border-slate-800 rounded-lg hover:border-blue-900"
                >
                  Clear Bike
                </button>
              </div>
            </div>

            <div className="relative w-full aspect-video rounded-xl overflow-hidden bg-black flex items-center justify-center select-none shadow-2xl border border-slate-800">
              <video ref={videoRef} className="hidden" playsInline muted />
              <canvas
                ref={canvasRef}
                onMouseDown={handleMouseDown}
                onMouseMove={handleMouseMove}
                onMouseUp={handleMouseUp}
                className={`w-full h-full object-contain ${
                  drawingMode ? 'cursor-crosshair' : 'cursor-default'
                }`}
              />
              {!isCameraActive && (
                <p className="text-slate-500 font-medium">Connecting webcam feed...</p>
              )}
            </div>
          </div>

          <div className="space-y-6">
            <div className="bg-slate-900 rounded-2xl p-5 border border-slate-800 space-y-4">
              <h2 className="text-lg font-semibold text-slate-200">Zone Status</h2>

              {/* Gate Area Card */}
              <div
                className={`p-4 rounded-xl border transition-all ${
                  zoneStatus.gate.present
                    ? 'border-red-500/60 bg-red-950/40'
                    : 'border-slate-800 bg-slate-950'
                }`}
              >
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-red-400">Gate Area</span>
                  <span className="text-xs bg-red-950 text-red-300 px-2.5 py-1 rounded-md border border-red-900/50">
                    &gt;30s (Repeat: 10s)
                  </span>
                </div>
                <div className="mt-3 flex justify-between items-center text-sm">
                  <span className="text-slate-400">Zone Defined:</span>
                  <span className={zones.gate ? 'text-emerald-400 font-medium' : 'text-slate-500'}>
                    {zones.gate ? 'Configured' : 'Not Drawn'}
                  </span>
                </div>
                <div className="mt-1 flex justify-between items-center text-sm">
                  <span className="text-slate-400">Person Presence:</span>
                  <span className={zoneStatus.gate.present ? 'text-red-400 font-bold' : 'text-slate-500'}>
                    {zoneStatus.gate.present ? `Active (${zoneStatus.gate.seconds}s)` : 'Clear'}
                  </span>
                </div>
              </div>

              {/* Bike Area Card */}
              <div
                className={`p-4 rounded-xl border transition-all ${
                  zoneStatus.bike.present
                    ? 'border-blue-500/60 bg-blue-950/40'
                    : 'border-slate-800 bg-slate-950'
                }`}
              >
                <div className="flex justify-between items-center">
                  <span className="font-semibold text-blue-400">Bike Area</span>
                  <span className="text-xs bg-blue-950 text-blue-300 px-2.5 py-1 rounded-md border border-blue-900/50">
                    &gt;20s (Repeat: 10s)
                  </span>
                </div>
                <div className="mt-3 flex justify-between items-center text-sm">
                  <span className="text-slate-400">Zone Defined:</span>
                  <span className={zones.bike ? 'text-emerald-400 font-medium' : 'text-slate-500'}>
                    {zones.bike ? 'Configured' : 'Not Drawn'}
                  </span>
                </div>
                <div className="mt-1 flex justify-between items-center text-sm">
                  <span className="text-slate-400">Person Presence:</span>
                  <span className={zoneStatus.bike.present ? 'text-blue-400 font-bold' : 'text-slate-500'}>
                    {zoneStatus.bike.present ? `Active (${zoneStatus.bike.seconds}s)` : 'Clear'}
                  </span>
                </div>
              </div>
            </div>

            <div className="bg-slate-900 rounded-2xl p-5 border border-slate-800 space-y-3">
              <h2 className="text-lg font-semibold text-slate-200">Alert Dispatch Log</h2>
              <div className="text-xs space-y-2 max-h-60 overflow-y-auto font-mono text-slate-400">
                {alertLogs.length === 0 ? (
                  <p className="text-slate-600">No alerts triggered yet.</p>
                ) : (
                  alertLogs.map((log, index) => (
                    <div
                      key={index}
                      className="bg-slate-950 p-2.5 rounded-lg border border-slate-800 text-emerald-400 flex items-center gap-2"
                    >
                      {log}
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </div>
    </main>
  );
}