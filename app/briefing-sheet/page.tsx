"use client";

import { useEffect, useState } from "react";
import { XMLParser } from "fast-xml-parser";
import { useFileLibrary, type SharedFolderEntry } from "../file-library-provider";

type BookingRoom = { room: string; arrival: string; departure: string; stayDays: number };
type VipRoom = { room: string; vip: string; arrival: string; departure: string; stayDays: number | null };
type BookingResults = { included: BookingRoom[]; excluded: BookingRoom[] };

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

function createParser() {
  return new XMLParser({ ignoreAttributes: false, trimValues: true, parseTagValue: false });
}

function recordFields(record: Record<string, unknown>) {
  return new Map(Object.entries(record).map(([key, value]) => [key.replace(/^.*:/, "").toUpperCase(), value]));
}

function roomValue(fields: Map<string, unknown>) {
  return valueText(fields.get("ROOM") ?? fields.get("ROOM_NO") ?? fields.get("ROOM_NUMBER"));
}

function extractBookingRooms(xml: string, targetDate: string): BookingResults {
  const root = createParser().parse(xml);
  const target = parseDate(targetDate);
  if (target == null) throw new Error("تاريخ البحث غير صالح.");
  const included = new Map<string, BookingRoom>();
  const excluded = new Map<string, BookingRoom>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const fields = recordFields(record);
    const room = roomValue(fields);
    const company = valueText(fields.get("COMPANY_NAME")).replace(/\s+/g, " ").trim();
    const arrival = valueText(fields.get("ARRIVAL"));
    const departure = valueText(fields.get("DEPARTURE"));
    if (room && /T-\s*BOOKING\.COM/i.test(company)) {
      const startDay = parseDate(arrival);
      const endDay = parseDate(departure);
      if (startDay != null && endDay != null && endDay >= startDay && target >= startDay && target <= endDay) {
        const stayDays = endDay - startDay;
        const item = { room, arrival, departure, stayDays };
        (stayDays > 15 ? excluded : included).set(room, item);
      }
    }
    Object.values(record).forEach(visit);
  };
  visit(root);
  const sort = (items: Map<string, BookingRoom>) => [...items.values()]
    .sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
  return { included: sort(included), excluded: sort(excluded) };
}

function extractVipRooms(xml: string): VipRoom[] {
  const root = createParser().parse(xml);
  const found = new Map<string, VipRoom>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const fields = recordFields(record);
    const room = roomValue(fields);
    const vip = valueText(fields.get("VIP"));
    if (room && (vip === "1" || vip === "2")) {
      const arrival = valueText(fields.get("ARRIVAL"));
      const departure = valueText(fields.get("DEPARTURE"));
      const startDay = parseDate(arrival);
      const endDay = parseDate(departure);
      found.set(room, { room, vip, arrival, departure, stayDays: startDay != null && endDay != null && endDay >= startDay ? endDay - startDay : null });
    }
    Object.values(record).forEach(visit);
  };
  visit(root);
  return [...found.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
}

export default function BriefingSheetPage() {
  const { reservations, getFile } = useFileLibrary();
  const [date, setDate] = useState("");
  const [inhFile, setInhFile] = useState<File | null>(null);
  const [rooms, setRooms] = useState<BookingRoom[]>([]);
  const [vipRooms, setVipRooms] = useState<VipRoom[]>([]);
  const [excludedRooms, setExcludedRooms] = useState<BookingRoom[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("ارفع ملف inh.xml لعرض غرف VIP، وأدخل تاريخ الوصول لعرض غرف Booking.com المطابقة.");

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setBusy(true);
      setRooms([]);
      setVipRooms([]);
      setExcludedRooms([]);
      try {
        let xmlFiles: File[];
        if (inhFile) {
          xmlFiles = [inhFile];
        } else {
          const entries = reservations.entries.filter((entry: SharedFolderEntry) => entry.name.toLowerCase() === "inh.xml");
          if (!entries.length) throw new Error("ارفع ملف inh.xml باستخدام زر الرفع، أو اربط مجلد الحجوزات الذي يحتوي عليه.");
          xmlFiles = await Promise.all(entries.map(entry => getFile("reservations", entry)));
        }
        const vipFound = new Map<string, VipRoom>();
        const bookingResults: BookingRoom[] = [];
        const excludedResults: BookingRoom[] = [];
        for (const file of xmlFiles) {
          if (!file.name.toLowerCase().endsWith(".xml")) throw new Error("الملف المختار يجب أن يكون بصيغة XML.");
          const xml = await file.text();
          extractVipRooms(xml).forEach(room => vipFound.set(room.room, room));
          if (date) {
            const result = extractBookingRooms(xml, date);
            bookingResults.push(...result.included);
            excludedResults.push(...result.excluded);
          }
        }
        const uniqueBooking = new Map(bookingResults.map(item => [item.room, item]));
        const uniqueExcluded = new Map(excludedResults.map(item => [item.room, item]));
        const sortedBooking = [...uniqueBooking.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
        const sortedExcluded = [...uniqueExcluded.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
        const sortedVip = [...vipFound.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
        if (cancelled) return;
        setRooms(sortedBooking);
        setVipRooms(sortedVip);
        setExcludedRooms(sortedExcluded);
        setExcludedRooms(sortedExcluded);
        if (date) {
          setMessage(sortedBooking.length
            ? `تم العثور على ${sortedBooking.length} غرفة Booking.com مطابقة بعد استبعاد ${sortedExcluded.length} غرفة تتجاوز إقامتها 15 يوماً.`
            : `لا توجد غرف Booking.com مطابقة لهذا التاريخ. الغرف المستبعدة: ${sortedExcluded.length}.`);
        } else {
          setMessage(`تم فحص ${inhFile?.name || "inh.xml"} واستخراج ${sortedVip.length} غرفة VIP. أدخل تاريخ الوصول للبحث عن غرف Booking.com.`);
        }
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
      <p className="muted">ارفع ملف inh.xml مباشرة أو استخدم الملف الموجود في مجلد الحجوزات المرتبط. يتم عرض بيانات غرف VIP التي تحمل القيمة 1 أو 2 بشكل مستقل عن شركة الحجز وتاريخ الوصول. عند البحث عن غرف Booking.com، تُستبعد أي إقامة تتجاوز 15 يوماً، وتظهر تفاصيلها في قسم مستقل. مدة الإقامة محسوبة كعدد الليالي بين الوصول والمغادرة.</p>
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
            setVipRooms([]);
            setExcludedRooms([]);
            setMessage(file ? `تم اختيار ${file.name}. سيتم استخراج غرف VIP تلقائياً.` : "لم يتم اختيار ملف.");
          }}
        />
        {inhFile && (
          <button type="button" className="add-button" onClick={() => { setInhFile(null); setRooms([]); setVipRooms([]); setExcludedRooms([]); setMessage("تمت إزالة الملف المرفوع. سيُستخدم ملف مجلد الحجوزات المرتبط إن وُجد."); }}>
            إزالة الملف
          </button>
        )}
      </div>
      <div className="upload">
        <label htmlFor="briefing-arrival-date">تاريخ الوصول (للبحث عن Booking.com)</label>
        <input id="briefing-arrival-date" type="date" value={date} onChange={event => setDate(event.target.value)} />
      </div>
      <div role="status" className="notice">{busy ? "جارٍ فحص inh.xml..." : message}</div>
      {!busy && vipRooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading">
            <h3>VIP Rooms ({vipRooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(vipRooms.map(item => item.room).join(","))}>نسخ أرقام غرف VIP</button>
          </div>
          <div className="table-wrap">
            <table><thead><tr><th>Room</th><th>VIP</th><th>Arrival</th><th>Departure</th><th>Stay (days)</th></tr></thead>
              <tbody>{vipRooms.map(item => <tr key={item.room}><td>{item.room}</td><td>{item.vip}</td><td>{item.arrival || "—"}</td><td>{item.departure || "—"}</td><td>{item.stayDays ?? "—"}</td></tr>)}</tbody></table>
          </div>
        </div>
      )}
      {!busy && date && excludedRooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading"><h3>الغرف المستبعدة (أكثر من 15 يومًا) ({excludedRooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(excludedRooms.map(item => item.room).join(","))}>نسخ أرقام الغرف المستبعدة</button></div>
          <div className="table-wrap"><table><thead><tr><th>Room</th><th>Arrival</th><th>Departure</th><th>Stay (days)</th></tr></thead>
            <tbody>{excludedRooms.map(item => <tr key={item.room}><td>{item.room}</td><td>{item.arrival}</td><td>{item.departure}</td><td>{item.stayDays}</td></tr>)}</tbody></table></div>
        </div>
      )}
      {!busy && date && excludedRooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading"><h3>الغرف المستبعدة (أكثر من 15 يومًا) ({excludedRooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(excludedRooms.map(item => item.room).join(","))}>نسخ أرقام الغرف المستبعدة</button></div>
          <div className="table-wrap"><table><thead><tr><th>Room</th><th>Arrival</th><th>Departure</th><th>Stay (days)</th></tr></thead>
            <tbody>{excludedRooms.map(item => <tr key={item.room}><td>{item.room}</td><td>{item.arrival}</td><td>{item.departure}</td><td>{item.stayDays}</td></tr>)}</tbody></table></div>
        </div>
      )}
      {!busy && rooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading">
            <h3>الغرف المطابقة ({rooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(rooms.map(item => item.room).join(","))}>نسخ أرقام الغرف</button>
          </div>
          <textarea readOnly rows={Math.min(8, Math.max(2, rooms.length))} value={rooms.map(item => item.room).join(", ")} aria-label="أرقام غرف Booking.com" />
          <div className="table-wrap">
            <table>
              <thead><tr><th>Room</th><th>Arrival</th><th>Departure</th><th>Stay (days)</th></tr></thead>
              <tbody>{rooms.map(item => <tr key={item.room}><td>{item.room}</td><td>{item.arrival}</td><td>{item.departure}</td><td>{item.stayDays}</td></tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
