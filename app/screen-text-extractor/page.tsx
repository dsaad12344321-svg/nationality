"use client";

import { useEffect, useRef, useState, type PointerEvent } from "react";
import { createWorker } from "tesseract.js";

type Selection = { x: number; y: number; width: number; height: number };

export default function ScreenTextExtractor() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [sharing, setSharing] = useState(false);
  const [captured, setCaptured] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  const [dragging, setDragging] = useState(false);
  const [busy, setBusy] = useState(false);
  const [progress, setProgress] = useState(0);
  const [text, setText] = useState("");
  const [message, setMessage] = useState("");
  const [error, setError] = useState(false);
  const [copied, setCopied] = useState(false);

  function stopSharing() {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setSharing(false);
  }

  useEffect(() => () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
  }, []);

  async function startSharing() {
    setMessage("");
    setError(false);
    setSelection(null);
    setCaptured(false);
    setText("");
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error("مشاركة الشاشة غير مدعومة في هذا المتصفح. استخدم إصدارًا حديثًا من Chrome أو Edge.");
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: { frameRate: 5 },
        audio: false,
      });
      streamRef.current = stream;
      const video = videoRef.current;
      if (!video) throw new Error("تعذر تجهيز معاينة الشاشة.");
      video.srcObject = stream;
      await video.play();
      setSharing(true);
      stream.getVideoTracks()[0]?.addEventListener("ended", () => {
        setSharing(false);
        streamRef.current = null;
      });
      setMessage("تم الاتصال. اعرض النص المطلوب ثم اضغط «التقاط صورة الشاشة».");
    } catch (err) {
      const name = err instanceof Error ? err.name : "";
      if (name === "NotAllowedError") setMessage("لم تسمح بمشاركة الشاشة. اضغط بدء المشاركة ووافق على نافذة المتصفح.");
      else setMessage(err instanceof Error ? err.message : "تعذر بدء مشاركة الشاشة.");
      setError(true);
    }
  }

  async function loadImageFile(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    if (!file.type.startsWith("image/")) {
      setMessage("يرجى اختيار ملف صورة صالح مثل PNG أو JPG.");
      setError(true);
      return;
    }
    const canvas = canvasRef.current;
    if (!canvas) return;
    setMessage("جارٍ فتح الصورة...");
    setError(false);
    setText("");
    setSelection(null);
    setCopied(false);
    try {
      const bitmap = await createImageBitmap(file);
      canvas.width = bitmap.width;
      canvas.height = bitmap.height;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("تعذر تجهيز مساحة عرض الصورة.");
      context.drawImage(bitmap, 0, 0);
      bitmap.close();
      stopSharing();
      setCaptured(true);
      setMessage("تم فتح الصورة. اسحب بالماوس حول النص المطلوب ثم اضغط استخراج النص.");
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "تعذر فتح الصورة المحددة.");
      setError(true);
    }
  }

  function captureFrame() {
    const video = videoRef.current;
    const canvas = canvasRef.current;
    if (!video || !canvas || !video.videoWidth || !video.videoHeight) {
      setMessage("انتظر حتى تظهر معاينة الشاشة ثم حاول مرة أخرى.");
      setError(true);
      return;
    }
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext("2d");
    if (!context) return;
    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    setCaptured(true);
    setSelection(null);
    setText("");
    stopSharing();
    setMessage("اسحب بالماوس لتحديد مستطيل حول النص الذي تريد استخراجه.");
    setError(false);
  }

  function getPoint(event: PointerEvent<HTMLCanvasElement>) {
    const canvas = canvasRef.current;
    if (!canvas) return { x: 0, y: 0 };
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(canvas.width, (event.clientX - rect.left) * canvas.width / rect.width)),
      y: Math.max(0, Math.min(canvas.height, (event.clientY - rect.top) * canvas.height / rect.height)),
    };
  }

  function onPointerDown(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!captured || busy) return;
    const point = getPoint(event);
    dragStartRef.current = point;
    setSelection({ x: point.x, y: point.y, width: 0, height: 0 });
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!dragging || !dragStartRef.current) return;
    const point = getPoint(event);
    const start = dragStartRef.current;
    setSelection({
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y),
    });
  }

  function onPointerUp(event: React.PointerEvent<HTMLCanvasElement>) {
    if (!dragging || !dragStartRef.current) return;
    onPointerMove(event);
    setDragging(false);
    dragStartRef.current = null;
  }

  async function recognizeSelection() {
    const canvas = canvasRef.current;
    if (!canvas || !selection || selection.width < 8 || selection.height < 8) {
      setMessage("حدد منطقة أكبر تحتوي على النص أولاً.");
      setError(true);
      return;
    }
    setBusy(true);
    setProgress(0);
    setText("");
    setMessage("جارٍ تحميل بيانات اللغة العربية والإنجليزية وقراءة النص...");
    setError(false);
    setCopied(false);
    let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
    try {
      const crop = document.createElement("canvas");
      crop.width = Math.round(selection.width);
      crop.height = Math.round(selection.height);
      const context = crop.getContext("2d");
      if (!context) throw new Error("تعذر تجهيز المنطقة المحددة.");
      context.drawImage(
        canvas,
        Math.round(selection.x), Math.round(selection.y),
        Math.round(selection.width), Math.round(selection.height),
        0, 0, crop.width, crop.height,
      );
      worker = await createWorker("ara+eng", 1, {
        logger: (event) => {
          if (typeof event.progress === "number") setProgress(Math.round(event.progress * 100));
          if (event.status) setMessage(event.status === "recognizing text" ? "جارٍ التعرف على النص..." : "جارٍ تجهيز محرك القراءة...");
        },
      });
      const result = await worker.recognize(crop);
      const extracted = result.data.text.trim();
      setText(extracted);
      setProgress(100);
      setMessage(extracted ? "اكتمل استخراج النص. يمكنك مراجعته وتعديله ثم نسخه." : "لم يتم العثور على نص واضح في المنطقة المحددة. جرّب تحديد منطقة أكبر أو أوضح.");
      setError(!extracted);
    } catch (err) {
      setMessage(err instanceof Error ? err.message : "حدث خطأ أثناء قراءة الصورة.");
      setError(true);
    } finally {
      if (worker) await worker.terminate();
      setBusy(false);
    }
  }

  async function copyText() {
    if (!text.trim()) return;
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setMessage("تم نسخ النص إلى الحافظة. يمكنك لصقه في أي برنامج.");
      setError(false);
    } catch {
      setMessage("لم يسمح المتصفح بالنسخ التلقائي. حدد النص في المربع وانسخه باستخدام Ctrl + C.");
      setError(true);
    }
  }

  const canvas = canvasRef.current;
  const overlay = selection && canvas ? {
    left: `${selection.x / canvas.width * 100}%`,
    top: `${selection.y / canvas.height * 100}%`,
    width: `${selection.width / canvas.width * 100}%`,
    height: `${selection.height / canvas.height * 100}%`,
  } : null;

  return (
    <main className="page" dir="rtl">
      <header className="hero">
        <p className="eyebrow">أداة مستقلة داخل مشروع nationality</p>
        <h1>استخراج النص من الشاشة</h1>
        <p>التقط صورة من شاشة أو نافذة تشاركها، وحدد أي جزء منها لاستخراج النص العربي أو الإنجليزي ونسخه.</p>
      </header>

      <section className="panel">
        <h2>1. مشاركة الشاشة</h2>
        <p className="muted">اضغط بدء المشاركة، ثم اختر الشاشة بالكامل أو نافذة برنامج أو تبويبًا من نافذة المتصفح. لن تبدأ المشاركة إلا بعد موافقتك من نافذة المتصفح.</p>
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap" }}>
          <button type="button" className="button" style={{ width: "auto", flex: "1 1 210px", marginTop: 0 }} onClick={startSharing} disabled={sharing || busy}>بدء مشاركة الشاشة</button>
          <button type="button" className="add-button" style={{ flex: "1 1 180px" }} onClick={captureFrame} disabled={!sharing || busy}>التقاط صورة الشاشة</button>
          <button type="button" className="remove-button" onClick={stopSharing} disabled={!sharing || busy}>إيقاف المشاركة</button>
        </div>
        <video ref={videoRef} muted playsInline style={{ display: sharing ? "block" : "none", width: "100%", maxHeight: 440, marginTop: 16, background: "#101820", borderRadius: 10 }} />
        {message && <div role="status" className={"notice" + (error ? " error" : " success")}>{message}</div>}
      </section>

      <section className="panel">
        <h2>أو استخراج النص من صورة محفوظة على الجهاز</h2>
        <p className="muted">اختر صورة PNG أو JPG أو JPEG أو WebP من جهازك. ستظهر هنا لتحديد منطقة النص، دون رفع الصورة إلى الموقع.</p>
        <input
          type="file"
          accept="image/png,image/jpeg,image/webp"
          onChange={loadImageFile}
          disabled={busy}
          style={{ display: "block", width: "100%", marginTop: 12 }}
        />
      </section>

      <section className="panel">
        <h2>2. تحديد منطقة النص</h2>
        <p className="muted">بعد التقاط الصورة، اسحب بالماوس فوق النص المطلوب. يمكنك إعادة التحديد في أي وقت.</p>
        <div style={{ position: "relative", width: "100%", overflow: "hidden", border: captured ? "1px solid #cbd6e2" : "none", borderRadius: 10, lineHeight: 0, touchAction: "none", display: captured ? "block" : "none" }}>
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            style={{ display: "block", width: "100%", height: "auto", cursor: busy ? "wait" : "crosshair", touchAction: "none" }}
          />
          {overlay && (
            <div style={{ position: "absolute", ...overlay, border: "2px solid #16a34a", background: "#16a34a22", pointerEvents: "none", boxSizing: "border-box" }} />
          )}
        </div>
        {!captured && <div style={{ padding: 30, border: "1px dashed #b8c8d9", borderRadius: 12, textAlign: "center", color: "#63758b", background: "#f9fbfd" }}>ابدأ مشاركة الشاشة ثم التقط صورة لعرضها هنا.</div>}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 16 }}>
          <button type="button" className="button" style={{ width: "auto", flex: "1 1 220px", marginTop: 0 }} onClick={recognizeSelection} disabled={!captured || !selection || selection.width < 8 || selection.height < 8 || busy}>استخراج النص من المنطقة المحددة</button>
          <button type="button" className="add-button" onClick={() => { setSelection(null); setText(""); }} disabled={!captured || busy}>مسح التحديد والنتيجة</button>
        </div>
        {busy && <div style={{ marginTop: 16 }}>
          <div style={{ display: "flex", justifyContent: "space-between", fontSize: 13, marginBottom: 7 }}><span>تقدم المعالجة</span><strong>{progress}%</strong></div>
          <div style={{ height: 9, background: "#e7eef5", borderRadius: 20, overflow: "hidden" }}><div style={{ width: `${progress}%`, height: "100%", background: "#1769aa", transition: "width .2s" }} /></div>
        </div>}
      </section>

      <section className="panel">
        <div className="section-heading">
          <div><h2>3. النص المستخرج</h2><p className="muted" style={{ marginTop: 6 }}>يمكنك تعديل النص قبل نسخه. تتم المعالجة داخل المتصفح.</p></div>
          <button type="button" className="add-button" onClick={copyText} disabled={!text.trim()}>نسخ النص</button>
        </div>
        <textarea
          value={text}
          onChange={(event) => { setText(event.target.value); setCopied(false); }}
          placeholder="سيظهر النص المستخرج هنا..."
          rows={10}
          spellCheck={false}
          dir="auto"
          style={{ display: "block", width: "100%", padding: 14, border: "1px solid #cbd6e2", borderRadius: 10, font: "15px/1.9 Arial,Tahoma,sans-serif", resize: "vertical", textAlign: "start", marginTop: 12 }}
        />
        {copied && <p className="saved-hint">تم النسخ بنجاح. استخدم Ctrl + V للصق النص في المكان المطلوب.</p>}
      </section>

      <section className="panel">
        <h2>ملاحظات مهمة</h2>
        <ul className="steps">
          <li>يمكنك مشاركة الشاشة أو اختيار صورة محفوظة على جهازك بصيغة PNG أو JPG أو WebP.</li>
          <li>هذه الأداة لا تعمل كطبقة عائمة فوق برامج Windows؛ بل تقرأ الصورة التي يشاركها المتصفح.</li>
          <li>قد تحتاج بيانات اللغة العربية إلى التحميل في أول استخدام، ويعتمد مستوى الدقة على وضوح النص وحجمه.</li>
          <li>لا تُرفع لقطة الشاشة إلى خادم المشروع؛ تتم عملية التعرف داخل المتصفح.</li>
        </ul>
      </section>
      <p className="foot">Screen Text Extractor — Arabic &amp; English OCR</p>
    </main>
  );
}
