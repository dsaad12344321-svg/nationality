"use client";

import { useEffect, useRef, useState, type PointerEvent, type ChangeEvent } from "react";
import { createWorker } from "tesseract.js";

type Selection = { x: number; y: number; width: number; height: number };

export default function ScreenTextExtractor() {
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [sharing, setSharing] = useState(false);
  const [captured, setCaptured] = useState(false);
  const [selections, setSelections] = useState<Selection[]>([]);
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
    setSelections([]);
    setCaptured(false);
    setText("");
    try {
      if (!navigator.mediaDevices?.getDisplayMedia) {
        throw new Error("مشاركة الشاشة غير مدعومة في هذا المتصفح. استخدم إصدارًا حديثًا من Chrome أو Edge.");
      }
      const stream = await navigator.mediaDevices.getDisplayMedia({ video: { frameRate: 5 }, audio: false });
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
      setMessage(name === "NotAllowedError" ? "لم تسمح بمشاركة الشاشة. اضغط بدء المشاركة ووافق على نافذة المتصفح." : err instanceof Error ? err.message : "تعذر بدء مشاركة الشاشة.");
      setError(true);
    }
  }

  async function loadImageFile(event: ChangeEvent<HTMLInputElement>) {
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
    setSelections([]);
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
      setMessage("تم فتح الصورة. اسحب بالماوس لتحديد عدة مربعات حول الحقول المطلوبة.");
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
    setSelections([]);
    setText("");
    stopSharing();
    setMessage("اسحب بالماوس لتحديد عدة مربعات حول النصوص التي تريد استخراجها.");
    setError(false);
  }

  function rotateImage(direction: "right" | "left") {
    const canvas = canvasRef.current;
    if (!canvas || !captured || busy) return;
    const source = document.createElement("canvas");
    source.width = canvas.width;
    source.height = canvas.height;
    const sourceContext = source.getContext("2d");
    const context = canvas.getContext("2d");
    if (!sourceContext || !context) return;
    sourceContext.drawImage(canvas, 0, 0);
    const width = canvas.width;
    const height = canvas.height;
    canvas.width = height;
    canvas.height = width;
    if (direction === "right") {
      context.translate(canvas.width, 0);
      context.rotate(Math.PI / 2);
    } else {
      context.translate(0, canvas.height);
      context.rotate(-Math.PI / 2);
    }
    context.drawImage(source, 0, 0);
    setSelections([]);
    setText("");
    setCopied(false);
    setMessage(direction === "right" ? "تم تدوير الصورة 90 درجة مع عقارب الساعة. أعد تحديد المربعات." : "تم تدوير الصورة 90 درجة عكس عقارب الساعة. أعد تحديد المربعات.");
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

  function onPointerDown(event: PointerEvent<HTMLCanvasElement>) {
    if (event.button !== 0 || !captured || busy) return;
    const point = getPoint(event);
    dragStartRef.current = point;
    setSelections((current) => [...current, { x: point.x, y: point.y, width: 0, height: 0 }]);
    setDragging(true);
    event.currentTarget.setPointerCapture(event.pointerId);
  }

  function onPointerMove(event: PointerEvent<HTMLCanvasElement>) {
    if (!dragging || !dragStartRef.current) return;
    const point = getPoint(event);
    const start = dragStartRef.current;
    const next = {
      x: Math.min(start.x, point.x),
      y: Math.min(start.y, point.y),
      width: Math.abs(point.x - start.x),
      height: Math.abs(point.y - start.y),
    };
    setSelections((current) => current.map((item, index) => index === current.length - 1 ? next : item));
  }

  function onPointerUp(event: PointerEvent<HTMLCanvasElement>) {
    if (!dragging || !dragStartRef.current) return;
    onPointerMove(event);
    setDragging(false);
    dragStartRef.current = null;
  }

  async function recognizeSelection() {
    const source = canvasRef.current;
    const validSelections = selections.filter((item) => item.width >= 8 && item.height >= 8);
    if (!source || validSelections.length === 0) {
      setMessage("حدد مربعًا واحدًا على الأقل حول النص المطلوب.");
      setError(true);
      return;
    }
    setBusy(true);
    setProgress(0);
    setText("");
    setMessage(`جارٍ قراءة ${validSelections.length} منطقة بالترتيب...`);
    setError(false);
    setCopied(false);
    let worker: Awaited<ReturnType<typeof createWorker>> | null = null;
    try {
      worker = await createWorker("ara+eng", 1, {
        logger: (event) => {
          if (typeof event.progress === "number") setProgress(Math.round(event.progress * 100));
          if (event.status) setMessage(event.status === "recognizing text" ? "جارٍ التعرف على النص..." : "جارٍ تجهيز محرك القراءة...");
        },
      });
      const extractedParts: string[] = [];
      for (let index = 0; index < validSelections.length; index++) {
        const area = validSelections[index];
        const crop = document.createElement("canvas");
        crop.width = Math.round(area.width);
        crop.height = Math.round(area.height);
        const context = crop.getContext("2d");
        if (!context) throw new Error("تعذر تجهيز إحدى المناطق المحددة.");
        context.drawImage(source, Math.round(area.x), Math.round(area.y), Math.round(area.width), Math.round(area.height), 0, 0, crop.width, crop.height);
        setMessage(`جارٍ استخراج النص من المربع ${index + 1} من ${validSelections.length}...`);
        const result = await worker.recognize(crop);
        const cleanText = result.data.text
          .replace(/\s+/g, " ")
          .trim()
          .replace(/\b([A-Za-z])([A-Za-z]*)/g, (_match, first: string, rest: string) => first.toUpperCase() + rest.toLowerCase());
        if (cleanText) extractedParts.push(cleanText);
        setProgress(Math.round(((index + 1) / validSelections.length) * 100));
      }
      const extracted = extractedParts
        .map((part, index) => ({ part, index }))
        .map(({ part, index }, _i, all) => part + (index < all.length - 1 ? (index === all.length - 2 ? "  " : " ") : ""))
        .join("")
        .trim();
      setText(extracted);
      setMessage(extracted ? "اكتمل استخراج النص من جميع المربعات في سطر واحد، وبالترتيب الذي حددتها به." : "لم يتم العثور على نص واضح. جرّب تحديد مناطق أكبر أو أوضح.");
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
  const overlays = canvas ? selections.map((area, index) => ({
    index,
    left: `${area.x / canvas.width * 100}%`,
    top: `${area.y / canvas.height * 100}%`,
    width: `${area.width / canvas.width * 100}%`,
    height: `${area.height / canvas.height * 100}%`,
  })) : [];

  return (
    <main className="page" dir="rtl">
      <header className="hero">
        <p className="eyebrow">أداة مستقلة داخل مشروع nationality</p>
        <h1>استخراج النص من الشاشة والصور</h1>
        <p>شارك الشاشة أو اختر صورة من جهازك، ثم حدد عدة حقول لاستخراج النص العربي أو الإنجليزي دفعة واحدة.</p>
      </header>

      <section className="panel">
        <h2>1. مشاركة الشاشة</h2>
        <p className="muted">اضغط بدء المشاركة، ثم اختر الشاشة بالكامل أو نافذة برنامج أو تبويبًا من نافذة المتصفح.</p>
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
        <p className="muted">اختر صورة PNG أو JPG أو JPEG أو WebP. ستتم معالجتها داخل المتصفح دون رفعها إلى الموقع.</p>
        <input type="file" accept="image/png,image/jpeg,image/webp" onChange={loadImageFile} disabled={busy} style={{ display: "block", width: "100%", marginTop: 12 }} />
      </section>

      <section className="panel">
        <h2>2. تحديد عدة مناطق للنص</h2>
        <p className="muted">اسحب بالماوس لتحديد مربع لكل حقل (مثل الاسم وتاريخ الميلاد ورقم الجواز). ستظهر أرقام المربعات حسب ترتيب رسمها، وسيُقرأ النص بالترتيب نفسه.</p>
        {captured && <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginBottom: 12 }}>
          <button type="button" className="add-button" onClick={() => rotateImage("right")} disabled={busy}>↻ تدوير مع عقارب الساعة</button>
          <button type="button" className="add-button" onClick={() => rotateImage("left")} disabled={busy}>↺ تدوير عكس عقارب الساعة</button>
        </div>}
        <div style={{ position: "relative", width: "100%", overflow: "hidden", border: captured ? "1px solid #cbd6e2" : "none", borderRadius: 10, lineHeight: 0, touchAction: "none", display: captured ? "block" : "none" }}>
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            onContextMenu={(event) => {
              event.preventDefault();
              if (busy || !captured) return;
              const rect = event.currentTarget.getBoundingClientRect();
              const x = (event.clientX - rect.left) * event.currentTarget.width / rect.width;
              const y = (event.clientY - rect.top) * event.currentTarget.height / rect.height;
              let targetIndex = -1;
              for (let i = selections.length - 1; i >= 0; i--) {
                const area = selections[i];
                if (x >= area.x && x <= area.x + area.width && y >= area.y && y <= area.y + area.height) {
                  targetIndex = i;
                  break;
                }
              }
              if (targetIndex >= 0) {
                setSelections((current) => current.filter((_area, index) => index !== targetIndex));
                setText("");
                setCopied(false);
                setMessage("تم حذف مربع التظليل المحدد.");
                setError(false);
              }
            }}
            style={{ display: "block", width: "100%", height: "auto", cursor: busy ? "wait" : "crosshair", touchAction: "none" }}
          />
          {overlays.map((area) => (
            <div key={area.index} style={{ position: "absolute", left: area.left, top: area.top, width: area.width, height: area.height, border: "2px solid #16a34a", background: "#16a34a22", pointerEvents: "none", boxSizing: "border-box", display: "flex", alignItems: "flex-start", justifyContent: "flex-start" }}>
              <span style={{ background: "#16a34a", color: "white", font: "bold 12px Arial", padding: "2px 5px", lineHeight: 1.3 }}>{area.index + 1}</span>
            </div>
          ))}
        </div>
        {!captured && <div style={{ padding: 30, border: "1px dashed #b8c8d9", borderRadius: 12, textAlign: "center", color: "#63758b", background: "#f9fbfd" }}>ابدأ مشاركة الشاشة والتقط صورة، أو اختر صورة من جهازك.</div>}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 16 }}>
          <button type="button" className="button" style={{ width: "auto", flex: "1 1 220px", marginTop: 0 }} onClick={recognizeSelection} disabled={!captured || !selections.some((area) => area.width >= 8 && area.height >= 8) || busy}>استخراج النص من جميع المربعات</button>
          <button type="button" className="add-button" onClick={() => { setSelections([]); setText(""); }} disabled={!captured || busy}>مسح المربعات والنتيجة</button>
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
        <textarea value={text} onChange={(event) => { setText(event.target.value); setCopied(false); }} placeholder="سيظهر النص المستخرج هنا..." rows={10} spellCheck={false} dir="auto" style={{ display: "block", width: "100%", padding: 14, border: "1px solid #cbd6e2", borderRadius: 10, font: "15px/1.9 Arial,Tahoma,sans-serif", resize: "vertical", textAlign: "start", marginTop: 12 }} />
        {copied && <p className="saved-hint">تم النسخ بنجاح. استخدم Ctrl + V للصق النص في المكان المطلوب.</p>}
      </section>

      <section className="panel">
        <h2>ملاحظات مهمة</h2>
        <ul className="steps">
          <li>يمكنك مشاركة الشاشة أو اختيار صورة محفوظة على جهازك بصيغة PNG أو JPG أو WebP.</li>
          <li>يمكن تحديد عدة مربعات واستخراج محتوياتها دفعة واحدة بالترتيب المرقّم.</li>
          <li>قد تحتاج بيانات اللغة العربية إلى التحميل في أول استخدام، وتعتمد الدقة على وضوح النص وحجمه.</li>
          <li>لا تُرفع الصورة إلى خادم المشروع؛ تتم عملية التعرف داخل المتصفح.</li>
        </ul>
      </section>
      <p className="foot">Screen Text Extractor — Arabic &amp; English OCR</p>
    </main>
  );
}
