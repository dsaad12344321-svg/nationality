"use client";

import { useEffect, useState } from "react";
import { XMLParser } from "fast-xml-parser";
import { useFileLibrary, type SharedFolderEntry } from "../file-library-provider";

type BookingRoom = { room: string; arrival: string; departure: string; stayDays: number; comment: string };
type VipRoom = { room: string; guestName: string; company: string; vip: string; arrival: string; departure: string; stayDays: number | null; comment: string };

function valueText(value: unknown): string {
  if (value == null) return "";
  if (typeof value === "string" || typeof value === "number") return String(value).trim();
  if (typeof value === "object" && "#text" in value) return valueText((value as Record<string, unknown>)["#text"]);
  return "";
}

function extractComments(fields: Map<string, unknown>): string {
  const comments: string[] = [];
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const comment = valueText(recordFields(record).get("RES_COMMENT"));
    if (comment && !comments.includes(comment)) comments.push(comment);
    Object.values(record).forEach(visit);
  };
  visit(fields.get("LIST_G_COMMENT_RESV_NAME_ID"));
  visit(fields.get("LIST_G_COMMENT_NAME_ID"));
  return comments.join(" | ");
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

function extractCompanyRooms(xml: string, companyPattern: RegExp): BookingRoom[] {
  const root = createParser().parse(xml);
  const found = new Map<string, BookingRoom>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const record = node as Record<string, unknown>;
    const fields = recordFields(record);
    const room = roomValue(fields);
    const company = valueText(fields.get("COMPANY_NAME")).replace(/\s+/g, " ").trim();
    const arrival = valueText(fields.get("ARRIVAL"));
    const departure = valueText(fields.get("DEPARTURE"));
    if (room && companyPattern.test(company)) {
      const startDay = parseDate(arrival);
      const endDay = parseDate(departure);
      if (startDay != null && endDay != null && endDay >= startDay) {
        found.set(room, { room, arrival, departure, stayDays: endDay - startDay, comment: extractComments(fields) });
      }
    }
    Object.values(record).forEach(visit);
  };
  visit(root);
  return [...found.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
}

function extractVipRooms(xml: string): { included: VipRoom[]; excluded: VipRoom[]; akary: VipRoom[] } {
  const root = createParser().parse(xml);
  const included = new Map<string, VipRoom>();
  const excluded = new Map<string, VipRoom>();
  const akary = new Map<string, VipRoom>();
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
      const fullName = valueText(fields.get("FULL_NAME"));
      const title = valueText(fields.get("GUEST_TITLE"));
      const guestName = [fullName, title].filter(Boolean).join(",");
      const company = valueText(fields.get("COMPANY_NAME")).replace(/\s+/g, " ").trim();
      const stayDays = startDay != null && endDay != null && endDay >= startDay ? endDay - startDay : null;
      const comment = extractComments(fields);
      const item = { room, guestName, company, vip, arrival, departure, stayDays, comment };
      if (/^T-\s*Akary$/i.test(company)) akary.set(room, item);
      // Booking.com and Book Online rooms are displayed in their dedicated tables, not VIP tables.
      else if (/T-\s*BOOKING\.COM/i.test(company) || /T-\s*BOOK\s*ONLINE/i.test(company)) {
        // Intentionally excluded from VIP and long-stay VIP lists.
      } else (stayDays != null && stayDays > 15 ? excluded : included).set(room, item);
    }
    Object.values(record).forEach(visit);
  };
  visit(root);
  const sort = (items: Map<string, VipRoom>) => [...items.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
  return { included: sort(included), excluded: sort(excluded), akary: sort(akary) };
}


type AlertColumns = { room: boolean; guestName: boolean; company: boolean; arrival: boolean; departure: boolean; stayDays: boolean; vip: boolean; comment: boolean; alert: boolean };

function extractRoomAlerts(xml: string): Map<string, string> {
  const root = createParser().parse(xml);
  const alerts = new Map<string, string[]>();
  const visit = (node: unknown) => {
    if (Array.isArray(node)) { node.forEach(visit); return; }
    if (!node || typeof node !== "object") return;
    const fields = recordFields(node as Record<string, unknown>);
    const room = roomValue(fields);
    const description = valueText(fields.get("DESCRIPTION")).replace(/\s+/g, " ").trim();
    if (room && description) {
      const values = alerts.get(room) ?? [];
      if (!values.includes(description)) values.push(description);
      alerts.set(room, values);
    }
    Object.values(node as Record<string, unknown>).forEach(visit);
  };
  visit(root);
  return new Map([...alerts].map(([room, values]) => [room, values.join(" | ")]));
}

export default function BriefingSheetPage() {
  const { reservations, getFile } = useFileLibrary();
  const [inhFile, setInhFile] = useState<File | null>(null);
  const [alertsFile, setAlertsFile] = useState<File | null>(null);
  const [roomAlerts, setRoomAlerts] = useState<Map<string, string>>(new Map());
  const [alertsMessage, setAlertsMessage] = useState("لم يتم رفع تقرير التنبيهات بعد.");
  const [visibleColumns, setVisibleColumns] = useState<AlertColumns>({
    room: true, guestName: true, company: true, arrival: true, departure: true,
    stayDays: true, vip: true, comment: true, alert: true,
  });
  const [rooms, setRooms] = useState<BookingRoom[]>([]);
  const [bookOnlineRooms, setBookOnlineRooms] = useState<BookingRoom[]>([]);
  const [vipRooms, setVipRooms] = useState<VipRoom[]>([]);
  const [excludedVipRooms, setExcludedVipRooms] = useState<VipRoom[]>([]);
  const [akaryVipRooms, setAkaryVipRooms] = useState<VipRoom[]>([]);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("ارفع ملف inh.xml لعرض غرف VIP وتقسيم حجوزات BOOKING.COM وBOOK ONLINE تلقائياً.");

  useEffect(() => {
    let cancelled = false;
    const loadAlerts = async () => {
      if (!alertsFile) {
        setRoomAlerts(new Map());
        setAlertsMessage("لم يتم رفع تقرير التنبيهات بعد.");
        return;
      }
      try {
        if (!alertsFile.name.toLowerCase().endsWith(".xml")) throw new Error("تقرير التنبيهات يجب أن يكون بصيغة XML.");
        const parsed = extractRoomAlerts(await alertsFile.text());
        if (cancelled) return;
        setRoomAlerts(parsed);
        setAlertsMessage(`تم تحميل ${alertsFile.name}: ${parsed.size} غرفة لديها تنبيهات.`);
      } catch (error) {
        if (!cancelled) {
          setRoomAlerts(new Map());
          setAlertsMessage(error instanceof Error ? error.message : "تعذر قراءة تقرير التنبيهات.");
        }
      }
    };
    void loadAlerts();
    return () => { cancelled = true; };
  }, [alertsFile]);

  const columnOptions: { key: keyof AlertColumns; label: string }[] = [
    { key: "room", label: "Room" }, { key: "guestName", label: "Guest Name" },
    { key: "company", label: "Company" }, { key: "arrival", label: "Arrival" },
    { key: "departure", label: "Departure" }, { key: "stayDays", label: "Stay" },
    { key: "vip", label: "VIP" }, { key: "comment", label: "Comment" },
    { key: "alert", label: "Alert" },
  ];
  const toggleColumn = (key: keyof AlertColumns) =>
    setVisibleColumns(current => ({ ...current, [key]: !current[key] }));

  useEffect(() => {
    let cancelled = false;
    const run = async () => {
      setBusy(true);
      setRooms([]);
      setBookOnlineRooms([]);
      setVipRooms([]);
      setExcludedVipRooms([]);
      setAkaryVipRooms([]);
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
        const excludedVipFound = new Map<string, VipRoom>();
        const akaryVipFound = new Map<string, VipRoom>();
        const bookingResults: BookingRoom[] = [];
        const bookOnlineResults: BookingRoom[] = [];
        for (const file of xmlFiles) {
          if (!file.name.toLowerCase().endsWith(".xml")) throw new Error("الملف المختار يجب أن يكون بصيغة XML.");
          const xml = await file.text();
          const vipResult = extractVipRooms(xml);
          vipResult.included.forEach(room => vipFound.set(room.room, room));
          vipResult.excluded.forEach(room => excludedVipFound.set(room.room, room));
          vipResult.akary.forEach(room => akaryVipFound.set(room.room, room));
          bookingResults.push(...extractCompanyRooms(xml, /T-\s*BOOKING\.COM/i));
          bookOnlineResults.push(...extractCompanyRooms(xml, /T-\s*BOOK\s*ONLINE/i));
        }
        const uniqueBooking = new Map(bookingResults.map(item => [item.room, item]));
        const sortedBooking = [...uniqueBooking.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
        const uniqueBookOnline = new Map(bookOnlineResults.map(item => [item.room, item]));
        const sortedBookOnline = [...uniqueBookOnline.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
        const sortedVip = [...vipFound.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true }));
        if (cancelled) return;
        setRooms(sortedBooking);
        setBookOnlineRooms(sortedBookOnline);
        setVipRooms(sortedVip);
        setExcludedVipRooms([...excludedVipFound.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true })));
        setAkaryVipRooms([...akaryVipFound.values()].sort((a, b) => a.room.localeCompare(b.room, undefined, { numeric: true })));
        setMessage(`تم فحص ${inhFile?.name || "inh.xml"} تلقائياً: ${sortedVip.length} غرفة VIP، و${sortedBooking.length} غرفة BOOKING.COM، و${sortedBookOnline.length} غرفة BOOK ONLINE.`);
      } catch (error) {
        if (!cancelled) setMessage(error instanceof Error ? error.message : "تعذر قراءة inh.xml.");
      } finally {
        if (!cancelled) setBusy(false);
      }
    };
    void run();
    return () => { cancelled = true; };
  }, [inhFile, reservations.entries, getFile]);

  return (
    <section className="panel">
      <h2>Briefing Sheet</h2>
      <p className="muted">يتم عرض بيانات غرف VIP (القيمة 1 أو 2) مع اسم النزيل وتواريخ الإقامة. حد 15 ليلة يُطبق على غرف VIP فقط؛ أما غرف Booking.com فتظهر دون استبعاد بسبب مدة الإقامة.</p>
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
            setBookOnlineRooms([]);
            setVipRooms([]);
            setExcludedVipRooms([]);
            setAkaryVipRooms([]);
            setMessage(file ? `تم اختيار ${file.name}. سيتم استخراج غرف VIP تلقائياً.` : "لم يتم اختيار ملف.");
          }}
        />
        {inhFile && (
          <button type="button" className="add-button" onClick={() => { setInhFile(null); setRooms([]); setBookOnlineRooms([]); setVipRooms([]); setExcludedVipRooms([]); setAkaryVipRooms([]); setMessage("تمت إزالة الملف المرفوع. سيُستخدم ملف مجلد الحجوزات المرتبط إن وُجد."); }}>
            إزالة الملف
          </button>
        )}
      </div>
      <div className="upload">
        <label htmlFor="briefing-alerts-file">تقرير التنبيهات alerts.xml</label>
        <input id="briefing-alerts-file" type="file" accept=".xml,application/xml,text/xml"
          onChange={event => setAlertsFile(event.target.files?.[0] || null)} />
        {alertsFile && <button type="button" className="add-button" onClick={() => setAlertsFile(null)}>إزالة تقرير التنبيهات</button>}
        <div className="muted" role="status">{alertsMessage}</div>
      </div>
      <div className="towel-results">
        <h3>إظهار / إخفاء الأعمدة</h3>
        <div className="upload" style={{ display: "flex", flexWrap: "wrap", gap: "12px" }}>
          {columnOptions.map(option => <label key={option.key} style={{ display: "inline-flex", alignItems: "center", gap: "6px" }}>
            <input type="checkbox" checked={visibleColumns[option.key]} onChange={() => toggleColumn(option.key)} />
            {option.label}
          </label>)}
        </div>
      </div>
      <div role="status" className="notice">{busy ? "جارٍ فحص inh.xml..." : message}</div>
      {!busy && vipRooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading">
            <h3>VIP Rooms ({vipRooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(vipRooms.map(item => item.room).join(","))}>نسخ أرقام غرف VIP</button>
          </div>
          <div className="table-wrap">
            <table><thead><tr>{visibleColumns.room && <th>Room</th>}{visibleColumns.guestName && <th>Guest Name</th>}{visibleColumns.company && <th>Company</th>}{visibleColumns.arrival && <th>Arrival</th>}{visibleColumns.departure && <th>Departure</th>}{visibleColumns.vip && <th>VIP</th>}{visibleColumns.comment && <th>Comment</th>}{visibleColumns.alert && <th>Alert</th>}</tr></thead>
              <tbody>{vipRooms.map(item => <tr key={item.room}>{visibleColumns.room && <td>{item.room}</td>}{visibleColumns.guestName && <td>{item.guestName || "—"}</td>}{visibleColumns.company && <td>{item.company || "—"}</td>}{visibleColumns.arrival && <td>{item.arrival || "—"}</td>}{visibleColumns.departure && <td>{item.departure || "—"}</td>}{visibleColumns.vip && <td>{item.vip}</td>}{visibleColumns.comment && <td>{item.comment || "—"}</td>}{visibleColumns.alert && <td>{roomAlerts.get(item.room) || "—"}</td>}</tr>)}</tbody></table>
          </div>
        </div>
      )}
      {!busy && excludedVipRooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading"><h3>غرف VIP المستبعدة (أكثر من 15 ليلة) ({excludedVipRooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(excludedVipRooms.map(item => item.room).join(","))}>نسخ أرقام غرف VIP المستبعدة</button></div>
          <div className="table-wrap"><table><thead><tr>{visibleColumns.room && <th>Room</th>}{visibleColumns.guestName && <th>Guest Name</th>}{visibleColumns.company && <th>Company</th>}{visibleColumns.arrival && <th>Arrival</th>}{visibleColumns.departure && <th>Departure</th>}{visibleColumns.stayDays && <th>Stay (nights)</th>}{visibleColumns.vip && <th>VIP</th>}{visibleColumns.comment && <th>Comment</th>}{visibleColumns.alert && <th>Alert</th>}</tr></thead>
            <tbody>{excludedVipRooms.map(item => <tr key={item.room}>{visibleColumns.room && <td>{item.room}</td>}{visibleColumns.guestName && <td>{item.guestName || "—"}</td>}{visibleColumns.company && <td>{item.company || "—"}</td>}{visibleColumns.arrival && <td>{item.arrival || "—"}</td>}{visibleColumns.departure && <td>{item.departure || "—"}</td>}{visibleColumns.stayDays && <td>{item.stayDays ?? "—"}</td>}{visibleColumns.vip && <td>{item.vip}</td>}{visibleColumns.comment && <td>{item.comment || "—"}</td>}{visibleColumns.alert && <td>{roomAlerts.get(item.room) || "—"}</td>}</tr>)}</tbody></table></div>
        </div>
      )}
      {!busy && akaryVipRooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading"><h3>غرف شركة T- Akary ({akaryVipRooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(akaryVipRooms.map(item => item.room).join(","))}>نسخ أرقام غرف T- Akary</button></div>
          <div className="table-wrap"><table><thead><tr>{visibleColumns.room && <th>Room</th>}{visibleColumns.guestName && <th>Guest Name</th>}{visibleColumns.company && <th>Company</th>}{visibleColumns.arrival && <th>Arrival</th>}{visibleColumns.departure && <th>Departure</th>}{visibleColumns.stayDays && <th>Stay (nights)</th>}{visibleColumns.vip && <th>VIP</th>}{visibleColumns.comment && <th>Comment</th>}{visibleColumns.alert && <th>Alert</th>}</tr></thead>
            <tbody>{akaryVipRooms.map(item => <tr key={item.room}>{visibleColumns.room && <td>{item.room}</td>}{visibleColumns.guestName && <td>{item.guestName || "—"}</td>}{visibleColumns.company && <td>{item.company || "—"}</td>}{visibleColumns.arrival && <td>{item.arrival || "—"}</td>}{visibleColumns.departure && <td>{item.departure || "—"}</td>}{visibleColumns.stayDays && <td>{item.stayDays ?? "—"}</td>}{visibleColumns.vip && <td>{item.vip}</td>}{visibleColumns.comment && <td>{item.comment || "—"}</td>}{visibleColumns.alert && <td>{roomAlerts.get(item.room) || "—"}</td>}</tr>)}</tbody></table></div>
        </div>
      )}
      {!busy && bookOnlineRooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading">
            <h3>BOOK ONLINE ({bookOnlineRooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(bookOnlineRooms.map(item => item.room).join(","))}>نسخ أرقام غرف BOOK ONLINE</button>
          </div>
          <textarea readOnly rows={Math.min(8, Math.max(2, bookOnlineRooms.length))} value={bookOnlineRooms.map(item => item.room).join(", ")} aria-label="أرقام غرف BOOK ONLINE" />
          <div className="table-wrap">
            <table>
              <thead><tr>{visibleColumns.room && <th>Room</th>}{visibleColumns.arrival && <th>Arrival</th>}{visibleColumns.departure && <th>Departure</th>}{visibleColumns.stayDays && <th>Stay (days)</th>}{visibleColumns.comment && <th>Comment</th>}{visibleColumns.alert && <th>Alert</th>}</tr></thead>
              <tbody>{bookOnlineRooms.map(item => <tr key={item.room}>{visibleColumns.room && <td>{item.room}</td>}{visibleColumns.arrival && <td>{item.arrival || "—"}</td>}{visibleColumns.departure && <td>{item.departure || "—"}</td>}{visibleColumns.stayDays && <td>{item.stayDays}</td>}{visibleColumns.comment && <td>{item.comment || "—"}</td>}{visibleColumns.alert && <td>{roomAlerts.get(item.room) || "—"}</td>}</tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
      {!busy && rooms.length > 0 && (
        <div className="towel-results">
          <div className="section-heading">
            <h3>BOOKING.COM ({rooms.length})</h3>
            <button type="button" className="add-button" onClick={() => void navigator.clipboard.writeText(rooms.map(item => item.room).join(","))}>نسخ أرقام الغرف</button>
          </div>
          <textarea readOnly rows={Math.min(8, Math.max(2, rooms.length))} value={rooms.map(item => item.room).join(", ")} aria-label="أرقام غرف Booking.com" />
          <div className="table-wrap">
            <table>
              <thead><tr>{visibleColumns.room && <th>Room</th>}{visibleColumns.arrival && <th>Arrival</th>}{visibleColumns.departure && <th>Departure</th>}{visibleColumns.stayDays && <th>Stay (days)</th>}{visibleColumns.comment && <th>Comment</th>}{visibleColumns.alert && <th>Alert</th>}</tr></thead>
              <tbody>{rooms.map(item => <tr key={item.room}>{visibleColumns.room && <td>{item.room}</td>}{visibleColumns.arrival && <td>{item.arrival}</td>}{visibleColumns.departure && <td>{item.departure}</td>}{visibleColumns.stayDays && <td>{item.stayDays}</td>}{visibleColumns.comment && <td>{item.comment || "—"}</td>}{visibleColumns.alert && <td>{roomAlerts.get(item.room) || "—"}</td>}</tr>)}</tbody>
            </table>
          </div>
        </div>
      )}
    </section>
  );
}
