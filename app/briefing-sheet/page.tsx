"use client";

import { useEffect, useState } from "react";
import { XMLParser } from "fast-xml-parser";
import { useFileLibrary, type SharedFolderEntry } from "../file-library-provider";

type BookingRoom = { room: string; arrival: string; departure: string };

function valueText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (typeof value === "object" && "#text" in value) return valueText((value as Record<string, unknown>)["#text"]);
  return "";
}

function parseDate(value: string): number | null {
  const text = value.trim();
  let match = text.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
  let day: number, month: number, year: number;
  if (match) {
    day = Number(match[1]); month = Number(match[2]); year = Number(match[3]);
    if (year < 100) year += 2000;
  } else {
    match = text.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/);
    if (!match) return null;
    year = Number(match[1]); month = Number(match[2]); day = Number(match[3]);
  }
  const date = new Date(Date.UTC(year, month - 1, day));
  return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day
    ? Math.floor(date.getTime() / 86400000) : null;
}

function extractBookingRooms(xml: string, targetDate: string): BookingRoom[] {
  const parser = new XMLParser({ ignoreAttributes: false, trimValues: true, parseTagValue: false });
  const root = parser.parse(xml);
  const target = parseDate(targetDate);
  if (target == null) throw new Error("تاريخ البحث غير صالح.");
  const found = new Map<string, BookingRoom[]>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const fields = new Map(Object.entries(record).map(([key, value]) => [key.replace(/^.*:/, "").toUpperCase(), value]));
    const room = valueText(fields.get("ROOM") ?? fields.get("ROOM_NO") ?? fields.get("ROOM_NUMBER"));
    const company = valueText(fields.get("COMPANY_NAME")).replace(/\s+/g, " ").trim();
    const arrival = valueText(fields.get("ARRIVAL"));
    const departure = valueText(fields.get("DEPARTURE"));
    if (room && /T-\s*BOOKING\.COM/i.test(company)) {
      const start = parseDate(arrival);
      const end = parseDate(departure);
      if (start != null && end != null && target >= start && target <= end) {
        const list = found.get(room) || [];
        list.push({ room, arrival, departure });
        found.set(room, list);
      }
    }
    Object.values(record).forEach(visit);
  };
  visit(root);
  return [...found.keys()]
    .sort((a, b) => a.localeCompare(b, undefined, { numeric: true }))
    .map(room => found.get(room)![0]);
}

export default function BriefingSheetPage() {
  const { reservations, getFile } = useFileLibrary();
  const [date, setDate] = useState("");
  const [inhFile, setInhFile] = useState<File | null>(null);
  const [rooms, setRooms] = useState<BookingRoom[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("ارفع ملف inh.xml ثم أدخل تاريخ الوصول لعرض غرف Booking.com المطابقة.");

  useEffect(() => {
    if (!date) { setRooms([]); setMessage("ارفع ملف inh.xml ثم أدخل تاريخ الوصول لعرض غرف Booking.com المطابقة."); return; }
    let cancelled = false;
    const run = async () => {
      setBusy(true);
      setRooms([]);
      try {
        let xmlFiles: File[];
        if (inhFile) {
          xmlFiles = [inhFile];
        } else {
          const entries = reservations.entries.filter((entry: SharedFolderEntry) => entry.name.toLowerCase() === "inh.xml");
          if (!entries.length) throw new Error("ارفع ملف inh.xml باستخدام زر الرفع، أو اربط مجلد الحجوزات الذي يحتوي عليه.");
          xmlFiles = await Promise.all(entries.map(entry => getFile("reservations", entry)));
        }
        const results: BookingRoom[] = [];
        for (const file of xmlFiles) {
          if (!file.name.toLowerCase().endsWith(".xml")) throw new Error("الملف المختار يجب أن يكون بصيغة XML.");
          results.push(...extractBookingRooms(await file.text(), date));
        }
        const unique = new Map(results.map(item => [item.room, item]));
        const sorted = [...unique.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
        if (cancelled) return;
        setRooms(sorted);
        setMessage(sorted.length ? `تم العثور على ${sorted.length} غرفة مطابقة باستخدام ${inhFile?.name || "inh.xml"}.` : "لا توجد غرف Booking.com مطابقة لهذا التاريخ.");
      } catch (error) {
        if (!cancelled) setMessage(error instanceof Error ? error.message : "تعذر قراءة inh.xml.");
      } finally {
        if (!cancelled) setBusy(false);
      }
    };
    void run();
    return () => { cancelled = true; };
  }, [date, inhFile, reservations.entries, getFile]);

  return (
    <section className="panel">
      <h2>Briefing Sheet</h2>
      <p className="muted">ارفع ملف inh.xml مباشرة أو استخدم الملف الموجود في مجلد الحجوزات المرتبط. أدخل تاريخ الوصول لعرض غرف T- Booking.Com التي تشمل إقامتها هذا التاريخ، مع احتساب يوم المغادرة ضمن الفترة.</p>
      <div className="upload">
        <label htmlFor="briefing-inh-file">ملف الحجوزات inh.xml</label>
        <input
          id="briefing-inh-file"
          type="file"
          accept=".xml,application/xml,text/xml"
          onChange={event => {
            const file = event.target.files?.[0] || null;
            setInhFile(file);
            setRooms([]);
            setMessage(file ? `تم اختيار ${file.name}. اختر تاريخ الوصول لبدء البحث.` : "لم يتم اختيار ملف.");
          }}
        />
        {inhFile && (
          <button type="button" className="add-button" onClick={() => { setInhFile(null); setRooms([]); setMessage("تمت إزالة الملف المرفوع. سيُستخدم ملف مجلد الحجوزات المرتبط إن وُجد."); }}>
            إزالة الملف
          </button>
        )}
      </div>
      <div className="upload">
        <label htmlFor="briefing-arrival-date">تاريخ الوصول</label>
        <input id="briefing-arrival-date" type="date" value={date} onChange={event => setDate(event.target.value)} />
      </div>
      <div role="status" className="notice">{busy ? "جارٍ البحث في inh.xml..." : message}</div>
      {!busy && rooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading">
            <h3>الغرف المطابقة ({rooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(rooms.map(item => item.room).join(","))}>نسخ أرقام الغرف</button>
          </div>
          <textarea readOnly rows={Math.min(8, Math.max(2, rooms.length))} value={rooms.map(item => item.room).join(", ")} aria-label="أرقام غرف Booking.com" />
          <div className="table-wrap">
            <table>
              <thead><tr><th>Room</th><th>Arrival</th><th>Departure</th></tr></thead>
              <tbody>{rooms.map(item => <tr key={item.room}><td>{item.room}</td><td>{item.arrival}</td><td>{item.departure}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
