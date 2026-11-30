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
        <p className="muted">اسحب بالماوس لتحديد مربع لكل حقل تريد قراءته (مثل الاسم وتاريخ الميلاد ورقم الجواز). يمكنك إضافة عدة مربعات، وسيُقرأ النص حسب ترتيب رسمها.</p>
        <div style={{ position: "relative", width: "100%", overflow: "hidden", border: captured ? "1px solid #cbd6e2" : "none", borderRadius: 10, lineHeight: 0, touchAction: "none", display: captured ? "block" : "none" }}>
          <canvas
            ref={canvasRef}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerUp}
            style={{ display: "block", width: "100%", height: "auto", cursor: busy ? "wait" : "crosshair", touchAction: "none" }}
          />
          {overlays.map((area) => (
            <div key={area.index} style={{ position: "absolute", left: area.left, top: area.top, width: area.width, height: area.height, border: "2px solid #16a34a", background: "#16a34a22", pointerEvents: "none", boxSizing: "border-box", display: "flex", alignItems: "flex-start", justifyContent: "flex-start" }}>
              <span style={{ background: "#16a34a", color: "white", font: "bold 12px Arial", padding: "2px 5px", lineHeight: 1.3 }}>{area.index + 1}</span>
            </div>
          ))}
        </div>
        {!captured && <div style={{ padding: 30, border: "1px dashed #b8c8d9", borderRadius: 12, textAlign: "center", color: "#63758b", background: "#f9fbfd" }}>ابدأ مشاركة الشاشة ثم التقط صورة لعرضها هنا.</div>}
        <div style={{ display: "flex", gap: 10, flexWrap: "wrap", marginTop: 16 }}>
          <button type="button" className="button" style={{ width: "auto", flex: "1 1 220px", marginTop: 0 }} onClick={recognizeSelection} disabled={!captured || !selections.some((area) => area.width >= 8 && area.height >= 8) || busy}>استخراج النص من جميع المربعات</button>
          <button type="button" className="add-button" onClick={() => { setSelections([]); setText(""); }} disabled={!captured || busy}>مسح التحديد والنتيجة</button>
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
