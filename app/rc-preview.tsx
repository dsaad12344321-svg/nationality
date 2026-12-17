"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { useFileLibrary, type SharedFolderEntry } from "./file-library-provider";

type InhGuest = {
  room: string;
  name: string;
  company: string;
  arrival: string;
  departure: string;
};

type RoomMove = { name: string; oldRoom: string; newRoom: string };
type RoomMoveMatch = { oldRoom: string; currentRoom: string; guestName: string };
type GuestRegistrationMatch = { guest: InhGuest; files: Array<{ entry: SharedFolderEntry; moveInfo?: RoomMoveMatch }> };

function normalizeRoom(value: string) {
  const digits = value.replace(/\D/g, "");
  return digits.length === 3 || digits.length === 4 ? digits.padStart(4, "0") : "";
}

function parseRoomQuery(query: string): string[] {
  const rooms = new Set<string>();
  const parts = query.replace(/(\d{3,4})\s*[-–—]\s*(\d{3,4})/g, "$1-$2")
    .split(/[,،;\s]+/).map((part) => part.trim()).filter(Boolean);
  for (const part of parts) {
    const range = part.match(/^(\d{3,4})-(\d{3,4})$/);
    if (range) {
      const start = Number(normalizeRoom(range[1]));
      const end = Number(normalizeRoom(range[2]));
      if (end < start) throw new Error("نهاية نطاق الغرف يجب أن تكون أكبر من بدايته.");
      if (end - start > 999) throw new Error("النطاق كبير جدًا. اختر نطاقًا لا يتجاوز 1000 غرفة.");
      for (let room = start; room <= end; room++) rooms.add(String(room).padStart(4, "0"));
      continue;
    }
    const room = normalizeRoom(part);
    if (!room) throw new Error("اكتب أرقام الغرف من 3 أو 4 أرقام، واستخدم فاصلة أو نطاقًا مثل 1077-1085.");
    rooms.add(room);
  }
  return [...rooms];
}

function roomsInFilename(name: string) {
  return (name.match(/(?<!\d)\d{3,4}(?!\d)/g) || []).map((room) => room.padStart(4, "0"));
}

async function parseInhPdf(file: File): Promise<InhGuest[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data: bytes }).promise;
  const guests: InhGuest[] = [];
  const datePattern = /^\d{2}-\d{2}-\d{2}$/;

  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const text = await page.getTextContent();
    const rows: Array<{ y: number; items: Array<{ x: number; text: string }> }> = [];
    for (const raw of text.items) {
      if (!("str" in raw) || !raw.str.trim() || !("transform" in raw)) continue;
      const item = raw as typeof raw & { transform: number[] };
      const x = item.transform[4];
      const y = item.transform[5];
      let row = rows.find((candidate) => Math.abs(candidate.y - y) <= 2.5);
      if (!row) {
        row = { y, items: [] };
        rows.push(row);
      }
      row.items.push({ x, text: item.str.trim() });
    }

    for (const row of rows) {
      const items = row.items.sort((a, b) => a.x - b.x);
      const roomItem = items.find((item) => item.x < 42 && /^\d{4}$/.test(item.text));
      if (!roomItem) continue;
      const dates = items.map((item) => item.text).filter((value) => datePattern.test(value));
      if (dates.length < 2) continue;
      const name = items.filter((item) => item.x >= 40 && item.x < 160).map((item) => item.text).join(" ").replace(/\s+/g, " ").trim();
      const company = items.filter((item) => item.x >= 160 && item.x < 315).map((item) => item.text).join(" ").replace(/\s+/g, " ").trim();
      if (!name) continue;
      guests.push({ room: roomItem.text, name, company, arrival: dates[0], departure: dates[1] });
    }
  }

  return guests;
}


function normalizeGuestName(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .replace(/^\*+/, "")
    .replace(/[,.;]/g, " ")
    .toLowerCase()
    .split(/\s+/)
    .filter((part) => part && !/^(mr|mrs|ms|miss|dr)$/.test(part))
    .join(" ")
    .trim();
}

async function parseRoomMovesPdf(file: File): Promise<RoomMove[]> {
  const pdfjs = await import("pdfjs-dist");
  pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
  const bytes = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjs.getDocument({ data: bytes }).promise;
  const moves: RoomMove[] = [];
  for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber++) {
    const page = await pdf.getPage(pageNumber);
    const text = await page.getTextContent();
    const rows: Array<{ y: number; items: Array<{ x: number; text: string }> }> = [];
    for (const raw of text.items) {
      if (!("str" in raw) || !raw.str.trim() || !("transform" in raw)) continue;
      const item = raw as typeof raw & { transform: number[] };
      const x = item.transform[4];
      const y = item.transform[5];
      let row = rows.find((candidate) => Math.abs(candidate.y - y) <= 2.5);
      if (!row) {
        row = { y, items: [] };
        rows.push(row);
      }
      row.items.push({ x, text: item.str.trim() });
    }
    for (const row of rows) {
      const items = row.items.sort((a, b) => a.x - b.x);
      const name = items.filter((item) => item.x >= 70 && item.x < 190).map((item) => item.text).join(" ").replace(/\s+/g, " ").trim();
      const oldRoomItem = items.find((item) => item.x >= 420 && item.x < 490 && /^\d{4}$/.test(item.text));
      const newRoomItem = items.find((item) => item.x >= 530 && item.x < 600 && /^\d{4}$/.test(item.text));
      if (!name || !oldRoomItem || !newRoomItem || !normalizeGuestName(name)) continue;
      moves.push({ name, oldRoom: oldRoomItem.text, newRoom: newRoomItem.text });
    }
  }
  return moves;
}

function arrivalDateValue(value: string): number {
  const match = value.match(/^(\d{2})-(\d{2})-(\d{2})$/);
  if (!match) return Number.NaN;
  const [, day, month, year] = match;
  return Date.UTC(2000 + Number(year), Number(month) - 1, Number(day));
}

export default function RCPreview() {
  const { registrations, setFolderPath, setFolderFiles, removeFolderFiles, refreshFolder, readBytes } = useFileLibrary();
  const [query, setQuery] = useState("");
  const [requestedRooms, setRequestedRooms] = useState<string[]>([]);
  const [inhGuests, setInhGuests] = useState<InhGuest[]>([]);
  const [inhFileName, setInhFileName] = useState("");
  const [roomMoves, setRoomMoves] = useState<RoomMove[]>([]);
  const [rmvFileName, setRmvFileName] = useState("");
  const [resultMoveInfo, setResultMoveInfo] = useState<Record<string, RoomMoveMatch>>({});
  const [results, setResults] = useState<SharedFolderEntry[]>([]);
  const [guestRegistrationMatches, setGuestRegistrationMatches] = useState<GuestRegistrationMatch[]>([]);
  const [selected, setSelected] = useState<SharedFolderEntry | null>(null);
  const [pdfData, setPdfData] = useState<Uint8Array | null>(null);
  const [pageNumber, setPageNumber] = useState(1);
  const [pageCount, setPageCount] = useState(0);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const inhInputRef = useRef<HTMLInputElement>(null);
  const rmvInputRef = useRef<HTMLInputElement>(null);
  const folderInputRef = useRef<HTMLInputElement>(null);
  const filesInputRef = useRef<HTMLInputElement>(null);
  const previewSectionRef = useRef<HTMLDivElement>(null);
  const previewReturnScrollYRef = useRef(0);
  const previewWasOpenRef = useRef(false);

  const pdfEntries = useMemo(
    () => registrations.entries.filter((entry) => entry.name.toLowerCase().endsWith(".pdf")),
    [registrations.entries],
  );
  const registrationFolders = useMemo(() => {
    const names = new Set<string>();
    for (const entry of pdfEntries) {
      const relative = entry.relativePath || entry.name;
      names.add(relative.includes("/") ? relative.split("/")[0] : "ملفات بدون مجلد");
    }
    return [...names].sort((a, b) => a.localeCompare(b, "en"));
  }, [pdfEntries]);
  const visibleGuests = useMemo(() => {
    if (!requestedRooms.length) return [];
    const wanted = new Set(requestedRooms);
    return inhGuests.filter((guest) => wanted.has(guest.room));
  }, [inhGuests, requestedRooms]);
  const typedArrivalRange = useMemo(() => {
    if (!query.trim() || !inhGuests.length) return null;
    let rooms: string[];
    try {
      rooms = parseRoomQuery(query);
    } catch {
      return null;
    }
    const wanted = new Set(rooms);
    const arrivals = inhGuests
      .filter((guest) => wanted.has(guest.room))
      .map((guest) => ({ date: guest.arrival, value: arrivalDateValue(guest.arrival), room: guest.room }))
      .filter((item) => Number.isFinite(item.value));
    if (!arrivals.length) return null;
    const earliest = arrivals.reduce((a, b) => b.value < a.value ? b : a);
    const latest = arrivals.reduce((a, b) => b.value > a.value ? b : a);
    const uniqueDates = [...new Map(arrivals.map((item) => [item.value, item])).values()]
      .sort((a, b) => a.value - b.value)
      .map((item) => item.date.slice(0, 5).replace("-", "/"));
    return { earliest, latest, uniqueDates };
  }, [query, inhGuests]);
  const visibleRoomGroups = useMemo(() => {
    const groups = new Map<string, InhGuest[]>();
    for (const room of requestedRooms) {
      const guests = visibleGuests.filter((guest) => guest.room === room);
      if (guests.length) groups.set(room, guests);
    }
    return [...groups.entries()].map(([room, guests]) => ({ room, guests }));
  }, [visibleGuests, requestedRooms]);

  async function uploadInh(file?: File) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setMessage("يرجى اختيار ملف PDF باسم inh.pdf.");
      return;
    }
    setBusy(true);
    setMessage("جارٍ قراءة ملف INH واستخراج بيانات الغرف...");
    try {
      const guests = await parseInhPdf(file);
      if (!guests.length) throw new Error("لم يتم العثور على سجلات غرف. تأكد أن ملف INH يحتوي على نص قابل للاستخراج وليس صورًا ممسوحة فقط.");
      setInhGuests(guests);
      setInhFileName(file.name);
      setRequestedRooms([]);
      setResults([]);
      setMessage("تم استخراج " + guests.length + " سجل غرفة من " + file.name + ". أدخل أرقام الغرف لعرض بياناتها.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر قراءة ملف INH.");
    } finally {
      setBusy(false);
      if (inhInputRef.current) inhInputRef.current.value = "";
    }
  }

  async function uploadRmv(file?: File) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith(".pdf")) {
      setMessage("يرجى اختيار تقرير Room Moves بصيغة PDF.");
      return;
    }
    setBusy(true);
    setMessage("جارٍ قراءة تقرير Room Moves...");
    try {
      const moves = await parseRoomMovesPdf(file);
      if (!moves.length) throw new Error("لم يتم العثور على حركات نقل غرف في التقرير. تأكد أن الملف هو تقرير Room Moves قابل لاستخراج النص.");
      setRoomMoves(moves);
      setRmvFileName(file.name);
      setResultMoveInfo({});
      setMessage("تم استخراج " + moves.length + " حركة نقل غرفة من " + file.name + ".");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر قراءة تقرير Room Moves.");
    } finally {
      setBusy(false);
      if (rmvInputRef.current) rmvInputRef.current.value = "";
    }
  }

  async function chooseFolder() {
    if (!window.desktopBridge) {
      folderInputRef.current?.click();
      return;
    }
    try {
      const path = await window.desktopBridge.selectFolder();
      if (!path) return;
      await setFolderPath("registration", path);
      setResults([]);
      setSelected(null);
      setMessage("تم ربط مجلد نماذج التسجيل وتحديث فهرس الملفات.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر ربط المجلد.");
    }
  }

  function searchRooms() {
    try {
      const requested = parseRoomQuery(query);
      if (!requested.length) { setMessage("أدخل رقم غرفة أو نطاقًا مثل 1077-1085."); return; }
      setRequestedRooms(requested);
      const wanted = new Set(requested);
      const selectedGuests = inhGuests.filter((guest) => wanted.has(guest.room));
      const allMatches = new Map<string, SharedFolderEntry>();
      const moveInfo: Record<string, RoomMoveMatch> = {};
      const guestMatches: GuestRegistrationMatch[] = [];
      let moveMatches = 0;
      for (const room of requested) {
        for (const guest of selectedGuests.filter((item) => item.room === room)) {
          const filesForGuest = new Map<string, { entry: SharedFolderEntry; moveInfo?: RoomMoveMatch }>();
          const directFiles = pdfEntries.filter((entry) => roomsInFilename(entry.relativePath || entry.name).includes(room));
          for (const entry of directFiles) { filesForGuest.set(entry.path, { entry }); allMatches.set(entry.path, entry); }
          const move = roomMoves.find((item) => item.newRoom === guest.room && normalizeGuestName(item.name) === normalizeGuestName(guest.name));
          if (move) {
            const oldRoomFiles = pdfEntries.filter((entry) => roomsInFilename(entry.relativePath || entry.name).includes(move.oldRoom));
            for (const entry of oldRoomFiles) {
              const info = { oldRoom: move.oldRoom, currentRoom: guest.room, guestName: guest.name };
              if (!filesForGuest.has(entry.path)) { filesForGuest.set(entry.path, { entry, moveInfo: info }); moveInfo[entry.path] = info; moveMatches++; }
              allMatches.set(entry.path, entry);
            }
          }
          guestMatches.push({ guest, files: [...filesForGuest.values()] });
        }
      }
      const matches = [...allMatches.values()];
      setGuestRegistrationMatches(guestMatches);
      setResultMoveInfo(moveInfo);
      setResults(matches);
      setSelected(null); setPdfData(null); setPageCount(0);
      setMessage("الغرف المطلوبة: " + requested.join("، ") + " — سجلات INH المطابقة: " + selectedGuests.length + " — ملفات RC المطابقة: " + matches.length + (moveMatches ? " — ملفات تم العثور عليها عبر Room Move: " + moveMatches : "") + (roomMoves.length ? "" : " — ارفع تقرير RMV لتفعيل البحث عن الغرف السابقة."));
    } catch (error) {
      setGuestRegistrationMatches([]);
      setMessage(error instanceof Error ? error.message : "تعذر تنفيذ البحث.");
    }
  }

  async function openPreview(entry: SharedFolderEntry) {
    if (!selected) previewReturnScrollYRef.current = window.scrollY;
    setBusy(true);
    setMessage("جارٍ تحميل الملف...");
    setSelected(entry);
    setPdfData(null);
    setPageNumber(1);
    setPageCount(0);
    try {
      const bytes = await readBytes("registration", entry);
      setPdfData(bytes);
      const pdfjs = await import("pdfjs-dist");
      pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
      const pdf = await pdfjs.getDocument({ data: bytes.slice() }).promise;
      setPageCount(pdf.numPages);
      setMessage("تم فتح الملف. اختر الصفحة التي تريد معاينتها أو طباعتها.");
    } catch (error) {
      setMessage(error instanceof Error ? error.message : "تعذر فتح ملف PDF.");
    } finally {
      setBusy(false);
    }
  }

  useEffect(() => {
    let cancelled = false;
    async function renderPage() {
      if (!pdfData || !selected || !canvasRef.current) return;
      try {
        const pdfjs = await import("pdfjs-dist");
        pdfjs.GlobalWorkerOptions.workerSrc = new URL("pdfjs-dist/build/pdf.worker.min.mjs", import.meta.url).toString();
        const pdf = await pdfjs.getDocument({ data: pdfData.slice() }).promise;
        const page = await pdf.getPage(pageNumber);
        const viewport = page.getViewport({ scale: 1.65 });
        const canvas = canvasRef.current;
        if (!canvas || cancelled) return;
        const context = canvas.getContext("2d");
        if (!context) return;
        canvas.width = Math.ceil(viewport.width);
        canvas.height = Math.ceil(viewport.height);
        await page.render({ canvasContext: context, viewport }).promise;
      } catch (error) {
        if (!cancelled) setMessage(error instanceof Error ? error.message : "تعذر عرض الصفحة.");
      }
    }
    void renderPage();
    return () => { cancelled = true; };
  }, [pdfData, selected, pageNumber]);

  useEffect(() => {
    if (selected && pdfData) {
      previewWasOpenRef.current = true;
      requestAnimationFrame(() => {
        previewSectionRef.current?.scrollIntoView({ behavior: "smooth", block: "start" });
      });
      return;
    }
    if (!selected && previewWasOpenRef.current) {
      previewWasOpenRef.current = false;
      requestAnimationFrame(() => {
        window.scrollTo({ top: previewReturnScrollYRef.current, behavior: "auto" });
      });
    }
  }, [selected, pdfData]);

  function printCurrentPage() {
    const canvas = canvasRef.current;
    if (!canvas || !selected) {
      setMessage("افتح ملفًا واختر صفحة قبل الطباعة.");
      return;
    }
    const image = canvas.toDataURL("image/png");
    const printFrame = document.createElement("iframe");
    printFrame.style.position = "fixed";
    printFrame.style.width = "0";
    printFrame.style.height = "0";
    printFrame.style.border = "0";
    printFrame.style.right = "0";
    printFrame.style.bottom = "0";
    document.body.appendChild(printFrame);
    const printDocument = printFrame.contentDocument;
    const printWindow = printFrame.contentWindow;
    if (!printDocument || !printWindow) {
      printFrame.remove();
      setMessage("تعذرت تهيئة صفحة الطباعة.");
      return;
    }
    printDocument.open();
    printDocument.write(`<!doctype html><html><head><title>${selected.name} - Page ${pageNumber}</title><style>@page{margin:8mm}html,body{margin:0;padding:0;text-align:center}img{display:block;max-width:100%;max-height:calc(100vh - 16mm);margin:auto;object-fit:contain}@media print{img{width:100%;height:auto}}</style></head><body><img src="${image}" /></body></html>`);
    printDocument.close();
    window.setTimeout(() => {
      printWindow.focus();
      printWindow.print();
      window.setTimeout(() => printFrame.remove(), 1200);
    }, 250);
  }

  return (
    <section className="panel">
      <h2>RC Preview</h2>
      <p className="muted">ارفع تقرير INH لقراءة بيانات النزلاء والغرف، ثم ابحث برقم غرفة أو عدة غرف أو نطاق متتالٍ لعرض بيانات كل غرفة وملف Registration Card المطابق. لا تحتاج الأداة إلى arr.pdf أو arr.xml.</p>
      <div className="upload">
        <label>ملف تقرير الغرف INH (PDF)</label>
        <input ref={inhInputRef} type="file" accept="application/pdf,.pdf" onChange={(event) => void uploadInh(event.target.files?.[0])} />
        <p className="saved-hint">{inhFileName ? "الملف المرفوع: " + inhFileName + " — السجلات المستخرجة: " + inhGuests.length : "اختر ملف inh.pdf لاستخراج رقم الغرفة والاسم والشركة وتاريخي الوصول والمغادرة."}</p>
      </div>
      <div className="upload" style={{ marginTop: 12 }}>
        <label>تقرير نقل الغرف Room Moves (RMV PDF)</label>
        <input ref={rmvInputRef} type="file" accept="application/pdf,.pdf" onChange={(event) => void uploadRmv(event.target.files?.[0])} />
        <p className="saved-hint">{rmvFileName ? "التقرير المرفوع: " + rmvFileName + " — حركات النقل المستخرجة: " + roomMoves.length : "ارفع rmv.pdf لتمكين البحث عن Registration Card باستخدام رقم الغرفة القديمة عند عدم وجود ملف للغرفة الحالية."}</p>
      </div>
      <div className="upload" style={{ marginTop: 12 }}>
        <label>مجلدات نماذج التسجيل PDF</label>
        {(typeof window === "undefined" || !window.desktopBridge) ? <>
          <button type="button" className="add-button" onClick={() => folderInputRef.current?.click()}>إضافة مجلد RC جديد</button>
          <input ref={folderInputRef} type="file" accept=".pdf,application/pdf" multiple {...({ webkitdirectory: "", directory: "" } as Record<string, string>)} onChange={(event) => {
            const files = Array.from(event.target.files || []).filter(file => file.name.toLowerCase().endsWith(".pdf"));
            if (files.length) {
              const entries = setFolderFiles("registration", files);
              setResults([]);
              setSelected(null);
              setPdfData(null);
              const folderName = (files[0] as File & { webkitRelativePath?: string }).webkitRelativePath?.split("/")[0] || "مجلد جديد";
              setMessage("تمت إضافة مجلد " + folderName + " ويحتوي على " + files.length + " ملف PDF. إجمالي الملفات: " + entries.length + ". يمكنك إضافة مجلدات تواريخ أخرى.");
            } else if (event.target.files?.length) {
              setMessage("لم يتم العثور على ملفات PDF داخل المجلد المحدد.");
            }
            event.target.value = "";
          }} style={{ display: "none" }} />
          <p className="saved-hint">اختر مجلد تاريخ واحدًا في كل مرة، مثل 15-12، ثم اضغط «إضافة مجلد RC جديد» مرة أخرى لاختيار 13-12 أو 29-11. ستبقى المجلدات السابقة محفوظة ولن تُستبدل.</p>
        </> : <>
          <button type="button" className="add-button" onClick={chooseFolder}>اختيار مجلد RC الرئيسي</button>
          <p className="saved-hint">في تطبيق سطح المكتب اختر المجلد الرئيسي الذي يحتوي على جميع مجلدات تواريخ الوصول.</p>
        </>}
        <p className="saved-hint">{registrations.loading ? "جارٍ فهرسة الملفات..." : "إجمالي ملفات PDF: " + pdfEntries.length}</p>
        {registrationFolders.length > 0 && <div style={{ display: "grid", gap: 8, marginTop: 10 }}>
          <strong>المجلدات المضافة:</strong>
          {registrationFolders.map((folderName) => {
            const count = pdfEntries.filter(entry => (entry.relativePath || entry.name).split("/")[0] === folderName || (folderName === "ملفات بدون مجلد" && !(entry.relativePath || entry.name).includes("/"))).length;
            return <div key={folderName} className="folder-result" style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 12 }}>
              <div><strong dir="ltr">{folderName}</strong><p className="muted">{count} ملف PDF</p></div>
              <button type="button" className="add-button" disabled={registrations.loading || (typeof window !== "undefined" && !!window.desktopBridge)} onClick={() => {
                if (!window.confirm("هل تريد حذف مجلد " + folderName + " وجميع ملفات PDF الموجودة بداخله من المكتبة؟")) return;
                void removeFolderFiles("registration", folderName).then(removed => {
                  setResults([]);
                  setSelected(null);
                  setPdfData(null);
                  setMessage("تم حذف مجلد " + folderName + " وإزالة " + removed + " ملفًا من المكتبة.");
                }).catch(error => setMessage(error instanceof Error ? error.message : "تعذر حذف المجلد."));
              }}>حذف المجلد</button>
            </div>;
          })}
        </div>}
        {registrations.path && <p className="saved-hint">{registrations.path}</p>}
      </div>
      <div className="uploads" style={{ marginTop: 16 }}>
        <label style={{ display: "grid", gap: 8, fontWeight: 700 }}>
          أرقام الغرف
          <input value={query} onChange={(event) => setQuery(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") searchRooms(); }} placeholder="0102 أو 0102,0103 أو 0102-0115" />
          {typedArrivalRange && (
            <span className="muted" style={{ fontSize: 12, fontWeight: 400, lineHeight: 1.7 }}>
              أقدم وصول: {typedArrivalRange.earliest.date} (غرفة {typedArrivalRange.earliest.room}) — أحدث وصول: {typedArrivalRange.latest.date} (غرفة {typedArrivalRange.latest.room})
              <br />
              تواريخ الوصول المميزة: {typedArrivalRange.uniqueDates.join(" - ")}
            </span>
          )}
        </label>
        <button type="button" className="button" style={{ marginTop: 0 }} onClick={searchRooms} disabled={registrations.loading}>بحث وعرض بيانات الغرف</button>
      </div>
      {message && <div className="notice" role="status">{message}</div>}
      {visibleGuests.length > 0 && (
        <div className="towel-results">
          <h3>بيانات الغرف من INH ({visibleRoomGroups.length})</h3>
          <div style={{ display: "grid", gap: 14 }}>
            {visibleRoomGroups.map((group) => (
              <article key={group.room} className="folder-result" style={{ border: "1px solid #d5e3d8", borderRadius: 12, padding: 14, background: "#f7fbf8" }}>
                <div style={{ display: "flex", justifyContent: "space-between", gap: 12, alignItems: "center", marginBottom: 10 }}>
                  <strong style={{ fontSize: 19 }}>غرفة {group.room}</strong><span style={{ color: "#16803d", fontWeight: 800 }}>INH</span>
                </div>
                {group.guests.map((guest, index) => {
                  const registration = guestRegistrationMatches.find((item) => item.guest.room === guest.room && item.guest.name === guest.name);
                  return <div key={group.room + "-" + index} style={{ borderTop: index ? "1px solid #d5e3d8" : "none", paddingTop: index ? 12 : 0, marginTop: index ? 12 : 0 }}>
                    <div style={{ color: "#16803d", fontWeight: 800, fontSize: 17, marginBottom: 10 }}>{guest.name}</div>
                    <div style={{ display: "grid", gap: 6, fontSize: 14 }}>
                      <div><strong>رقم الغرفة:</strong> {guest.room}</div><div><strong>الشركة:</strong> {guest.company || "غير محددة"}</div><div><strong>تاريخ الوصول:</strong> {guest.arrival}</div><div><strong>تاريخ المغادرة:</strong> {guest.departure}</div>
                    </div>
                    <div style={{ marginTop: 12, display: "grid", gap: 8 }}>
                      {registration?.files.length ? registration.files.map(({ entry, moveInfo }) => (
                        <details key={entry.path} className="folder-result" style={{ background: "white", border: "1px solid #dce5e8", borderRadius: 9, padding: 10 }}>
                          <summary style={{ cursor: "pointer", fontWeight: 700, direction: "ltr", textAlign: "left" }}>{entry.relativePath || entry.name}</summary>
                          <div style={{ marginTop: 8, display: "grid", gap: 6 }}>
                            <p className="muted">الغرف في اسم الملف: {roomsInFilename(entry.relativePath || entry.name).join("، ")}</p>
                            {moveInfo && <p className="muted" style={{ color: "#9a6700", fontWeight: 700 }}>تم العثور عليه عبر نقل الغرفة: {moveInfo.oldRoom} ← {moveInfo.currentRoom} ({moveInfo.guestName})</p>}
                            <button type="button" className="add-button" disabled={busy} onClick={() => void openPreview(entry)}>{selected?.path === entry.path ? "الملف المحدد" : "فتح المعاينة"}</button>
                          </div>
                        </details>
                      )) : <p className="muted" style={{ fontSize: 13 }}>لا يوجد ملف Registration Card مطابق لهذه الغرفة ضمن المجلدات المضافة.</p>}
                    </div>
                  </div>;
                })}
              </article>
            ))}
          </div>
        </div>
      )}
      {requestedRooms.length > 0 && visibleGuests.length === 0 && inhGuests.length > 0 && <div className="notice">لم يتم العثور على بيانات INH للغرف المحددة داخل الملف المرفوع.</div>}
      {selected && pdfData && (
        <div ref={previewSectionRef} className="towel-results" style={{ scrollMarginTop: 18 }}>
          <div className="section-heading">
            <div><h3 dir="ltr">{selected.name}</h3><p className="muted">عدد الصفحات: {pageCount}</p></div>
            <div style={{ display: "flex", gap: 8, flexWrap: "wrap" }}>
              <button type="button" className="add-button" onClick={printCurrentPage}>طباعة الصفحة {pageNumber}</button>
              <button type="button" className="add-button" onClick={() => { setSelected(null); setPdfData(null); setPageCount(0); }}>إغلاق المعاينة</button>
            </div>
          </div>
          <div className="uploads" style={{ margin: "14px 0", alignItems: "center" }}>
            <button type="button" className="add-button" disabled={pageNumber <= 1} onClick={() => setPageNumber((value) => Math.max(1, value - 1))}>الصفحة السابقة</button>
            <label style={{ display: "flex", alignItems: "center", gap: 8 }}>صفحة
              <input type="number" min={1} max={pageCount} value={pageNumber} onChange={(event) => setPageNumber(Math.min(pageCount || 1, Math.max(1, Number(event.target.value) || 1)))} style={{ width: 90 }} />
              من {pageCount}
            </label>
            <button type="button" className="add-button" disabled={pageNumber >= pageCount} onClick={() => setPageNumber((value) => Math.min(pageCount, value + 1))}>الصفحة التالية</button>
          </div>
          <div style={{ background: "#e9eef4", padding: 12, overflow: "auto", textAlign: "center", borderRadius: 10 }}>
            <canvas ref={canvasRef} style={{ maxWidth: "100%", height: "auto", background: "white", boxShadow: "0 2px 12px #0002" }} />
          </div>
        </div>
      )}
    </section>
  );
}
