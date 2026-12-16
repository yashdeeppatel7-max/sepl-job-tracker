// Turns the JSON from daily.sql / weekly.sql into an email and sends it through Gmail.
//
//   node summaries/send.mjs daily  data.json recipients.json
//   node summaries/send.mjs weekly data.json recipients.json
//
// recipients.json comes from recipients.sql: the login emails of the active Director(s) and CEO(s).
//
// Environment:
//   GMAIL_USER, GMAIL_APP_PASSWORD  the Gmail address that sends, and its 16-letter app password
//   MAIL_TO_DIRECTOR, MAIL_TO_CEO   optional: other addresses to use instead (comma-separated)
//   ONLY_DIRECTOR=true              send only to the Director (used for test runs)
//   DRY_RUN=true                    write the email to summary-preview.html instead of sending (local testing)
//
// The repository is public, so nothing about the data or the addresses is ever printed
// in the GitHub log. Only counts and success/failure are logged.
import { readFileSync, writeFileSync } from 'node:fs';

const APP_URL = 'https://yashdeeppatel7-max.github.io/sepl-job-tracker/';
const MAX_LIST = 15;     // lines per section before "+N more"
const ORANGE = '#E8731A', BLUE = '#1F4E8C';

const [kind, file, rcptFile] = process.argv.slice(2);
if (!['daily', 'weekly'].includes(kind) || !file) {
  console.error('usage: send.mjs daily|weekly data.json [recipients.json]');
  process.exit(2);
}
const data = JSON.parse(readFileSync(file, 'utf8'));

// ---------- helpers ----------
const inr = (n) => '₹' + Math.round(Number(n) || 0).toLocaleString('en-IN');
const crore = (n) => { n = Number(n) || 0; return n >= 1e7 ? `₹${(n / 1e7).toFixed(2)} Cr` : n >= 1e5 ? `₹${(n / 1e5).toFixed(1)} L` : inr(n); };
const short = (s, n = 40) => { s = String(s ?? '').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s; };
const day = (iso) => new Date(iso + 'T00:00:00Z').toLocaleDateString('en-IN', { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
const plural = (n, one, many = one + 's') => `${n} ${n === 1 ? one : many}`;
const po = (r) => `${r.job}${r.cust ? ' ' + r.cust : ''}`;
const esc = (s) => String(s).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

// A report is a list of blocks: { p: 'text' } or { title, rows: [...], more, note }
function section(blocks, title, rows, fmt, color) {
  if (!rows.length) return;
  blocks.push({ title, color, rows: rows.slice(0, MAX_LIST).map(fmt), more: Math.max(0, rows.length - MAX_LIST) });
}

// "Pump shaft, Impeller → Final lathe machining (Ramesh)": items sharing a stage go on one line
function movedText(items) {
  const groups = new Map();
  for (const it of items) {
    const key = `${it.stage}|${it.status}|${it.by}`;
    if (!groups.has(key)) groups.set(key, { ...it, names: [] });
    groups.get(key).names.push(short(it.item, 30));
  }
  return [...groups.values()].map((g) => {
    const names = g.names.length > 4 ? `${g.names.length} items` : g.names.join(', ');
    const st = g.status === 'in_progress' ? ' (started)' : g.status === 'skipped' ? ' (skipped)' : '';
    return `${names} → ${g.stage}${st}${g.by ? ` (${g.by})` : ''}`;
  }).join('; ');
}

// ---------- daily ----------
// At a glance: three totals, then one short table each for work moved, POs ready for despatch (RFD)
// and despatches. No money in this email.

// "PIN BUSH FOR COUPLING:PN:2 20..." -> "Pin bush for coupling"; "SHAFT,TOP;PN:217..." -> "Shaft top"
function itemName(raw) {
  let s = String(raw ?? '').split(/\s*(?:\bP\s*\/?\s*N\b\s*[:.\-]?|\bDRG\b|\bPART NO\b|;|\(|\[)/i)[0];
  const comma = s.indexOf(',');
  if (comma >= 10) s = s.slice(0, comma);
  s = s.replace(/[,:]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!s) s = String(raw ?? '').trim();
  s = s.split(' ').map((w) => (/\d/.test(w) ? w : w.toLowerCase())).join(' ').replace(/^[a-z]/, (c) => c.toUpperCase());
  return short(s, 34);
}
// distinct short names with counts: "Top intermediate shaft ×2, Bottom intermediate shaft"
function itemList(items, max = 3) {
  const m = new Map();
  for (const it of items) { const n = itemName(it.item); m.set(n, (m.get(n) || 0) + 1); }
  const parts = [...m].map(([n, c]) => (c > 1 ? `${n} ×${c}` : n));
  return parts.length > max ? `${parts.slice(0, max).join(', ')} +${parts.length - max} more` : parts.join(', ');
}

function daily(d) {
  const window = Date.parse(d.today) - Date.parse(d.since) > 86400000 ? `since ${day(d.since)}` : `yesterday, ${day(d.since)}`;

  // work moved: one row per PO and stage reached
  const moved = [];
  for (const m of d.moves) {
    const groups = new Map();
    for (const it of m.items) {
      const key = `${it.stage}|${it.status}`;
      if (!groups.has(key)) groups.set(key, { stage: it.stage, status: it.status, by: new Set(), items: [] });
      const g = groups.get(key); g.items.push(it); if (it.by) g.by.add(it.by.split(' ')[0]);
    }
    for (const g of groups.values()) moved.push({ job: m.job, cust: m.cust, items: g.items,
      stage: g.stage + (g.status === 'in_progress' ? ' (started)' : g.status === 'skipped' ? ' (skipped)' : ''), by: [...g.by].join(', ') });
  }
  const movedItems = d.moves.reduce((n, m) => n + m.items.length, 0);
  const rfdItems = d.rfd.reduce((n, m) => n + m.items.length, 0);
  const despItems = d.despatches.reduce((n, m) => n + m.items.length, 0);

  const B = [];
  B.push({ tiles: [
    { n: d.moves.length, label: d.moves.length === 1 ? 'PO moved' : 'POs moved', sub: plural(movedItems, 'item'), color: BLUE },
    { n: d.rfd.length, label: d.rfd.length === 1 ? 'PO ready (RFD)' : 'POs ready (RFD)', sub: plural(rfdItems, 'item'), color: ORANGE },
    { n: d.despatches.length, label: d.despatches.length === 1 ? 'PO despatched' : 'POs despatched', sub: plural(despItems, 'item'), color: '#2E7D32' }] });

  B.push({ table: true, title: `Work moved ${window}`, color: BLUE, cols: ['PO', 'Items', 'Now at'],
    rows: moved.map((r) => [`<b>${esc(r.job)}</b><br><span style="color:#666;font-size:12px">${esc(r.cust)}</span>`,
      esc(itemList(r.items)), `${esc(r.stage)}${r.by ? `<br><span style="color:#666;font-size:12px">${esc(r.by)}</span>` : ''}`]),
    empty: 'No stage updates were entered.' });

  B.push({ table: true, title: 'Ready for despatch (RFD)', color: ORANGE, cols: ['PO', 'Items waiting', 'Ready'],
    rows: d.rfd.map((r) => [`<b>${esc(r.job)}</b><br><span style="color:#666;font-size:12px">${esc(r.cust)}</span>`,
      esc(itemList(r.items)) + (r.items.some((i) => i.part) ? ' <span style="color:#666">(part sent)</span>' : ''),
      r.days > 0 ? plural(r.days, 'day') : 'today']),
    empty: 'No PO is waiting for despatch.' });

  B.push({ table: true, title: `Despatched ${window}`, color: '#2E7D32', cols: ['PO', 'Items'],
    rows: d.despatches.map((r) => [`<b>${esc(r.job)}</b><br><span style="color:#666;font-size:12px">${esc(r.cust)}</span>`,
      esc(itemList(r.items, 4)) + (r.items.some((i) => i.part) ? ' <span style="color:#666">(part)</span>' : '')]),
    empty: 'Nothing was despatched.' });

  const subject = `SEPL daily, ${day(d.today)}: ${d.moves.length} moved · ${d.rfd.length} RFD · ${d.despatches.length} despatched`;
  return { subject, title: `Daily update · ${day(d.today)}`, blocks: B };
}

// ---------- weekly ----------
function weekly(w) {
  const B = [];
  if (!w.count) B.push({ p: 'No unpaid customer invoices.' });
  else {
    const a = w.aging;
    B.push({ p: `Customers owe <b style="font-size:20px;color:${BLUE}">${inr(w.total)}</b> on ${plural(Number(w.count), 'invoice')}.` });
    B.push({ title: 'By age of invoice', color: BLUE, rows: [
      `0–30 days: <b>${inr(a.d0_30)}</b>`, `31–60 days: <b>${inr(a.d31_60)}</b>`,
      `61–90 days: <b>${inr(a.d61_90)}</b>`, `Over 90 days: <b>${inr(a.d90)}</b>`], more: 0 });
  }
  B.push({ p: `Received in the last 7 days: <b>${inr(w.received_7d)}</b>` });

  section(B, `Past due date: ${w.past_due_date.length}`, w.past_due_date,
    (i) => `<b>${esc(i.cust)}</b> ${inr(i.balance)} · ${esc(i.invoice_no)} · due ${day(i.due_date)}`, ORANGE);
  section(B, 'By customer', w.by_customer,
    (c) => `<b>${esc(c.cust || '(no customer)')}</b> ${inr(c.balance)} · ${plural(Number(c.n), 'invoice')}, oldest ${c.oldest} days`, BLUE);
  section(B, 'Oldest unpaid', w.oldest,
    (i) => `<b>${esc(i.invoice_no)}</b> · ${esc(i.cust)} ${inr(i.balance)}${i.part_paid ? ' (part paid)' : ''} · ${i.age} days`, ORANGE);
  if (Number(w.bills_total) > 0)
    section(B, `We owe suppliers: ${inr(w.bills_total)}`, w.bills,
      (b) => `<b>${esc(short(b.vendor, 30))}</b> ${inr(b.amount)} · bill ${esc(b.bill_no)} · ${b.age} days`, BLUE);
  const na = Number(w.no_amount);
  if (na > 0) B.push({ p: `Note: ${plural(na, 'unpaid invoice')} ${na === 1 ? 'has' : 'have'} no amount entered, so ${na === 1 ? 'it is' : 'they are'} not counted above.` });

  return { subject: `SEPL payments due, ${day(w.today)}: ${crore(w.total)} outstanding`, title: `Payments due · ${day(w.today)}`, blocks: B };
}

// ---------- render ----------
function html(r) {
  const cell = 'padding:7px 8px;border-bottom:1px solid #eceef1;vertical-align:top';
  const body = r.blocks.map((b) => {
    if (b.p) return `<p style="margin:14px 0">${b.p}</p>`;
    if (b.tiles) return `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin:16px 0 4px;border-collapse:separate;border-spacing:6px 0"><tr>${
      b.tiles.map((t) => `<td width="${Math.floor(100 / b.tiles.length)}%" style="background:#f6f7f9;border-top:4px solid ${t.color};border-radius:6px;padding:10px 8px;text-align:center">
        <div style="font-size:28px;font-weight:bold;color:${t.color};line-height:1.1">${t.n}</div>
        <div style="font-size:12px;font-weight:bold;color:#1d1d1f">${esc(t.label)}</div>
        <div style="font-size:12px;color:#666">${esc(t.sub)}</div></td>`).join('')}</tr></table>`;
    const head = `<h3 style="margin:22px 0 6px;font-size:15px;color:${b.color}">${esc(b.title)}</h3>`;
    if (b.table) {
      if (!b.rows.length) return head + `<p style="margin:0;color:#666">${esc(b.empty)}</p>`;
      return head + `<table width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;font-size:13px;border-top:2px solid ${b.color}">
        <tr>${b.cols.map((c) => `<th align="left" style="${cell};background:#f6f7f9;font-size:12px;color:#444">${esc(c)}</th>`).join('')}</tr>
        ${b.rows.map((row) => `<tr>${row.map((x, i) => `<td style="${cell}${i === 0 ? ';white-space:nowrap' : ''}">${x}</td>`).join('')}</tr>`).join('')}</table>`;
    }
    return head.replace('<h3 style="', `<h3 style="border-bottom:2px solid ${b.color};padding-bottom:4px;`) +
      `<ul style="margin:0;padding-left:20px">${b.rows.map((x) => `<li style="margin:4px 0">${x}</li>`).join('')}</ul>
       ${b.more ? `<p style="margin:4px 0;color:#666">…and ${b.more} more in the app</p>` : ''}`;
  }).join('\n');
  return `<!doctype html><html><body style="margin:0;background:#f4f5f7">
<div style="max-width:640px;margin:0 auto;font-family:Arial,Helvetica,sans-serif;font-size:14px;line-height:1.4;color:#1d1d1f;background:#fff">
  <div style="background:${BLUE};color:#fff;padding:14px 20px;border-bottom:4px solid ${ORANGE}">
    <div style="font-size:18px;font-weight:bold">SEPL PO Status</div>
    <div style="font-size:14px;opacity:.9">${esc(r.title)}</div>
  </div>
  <div style="padding:4px 14px 20px">${body}
    <p style="margin:24px 0 0"><a href="${APP_URL}" style="background:${ORANGE};color:#fff;text-decoration:none;padding:10px 16px;border-radius:6px;display:inline-block">Open the app</a></p>
  </div>
</div></body></html>`;
}
function text(r) {
  const strip = (s) => String(s).replace(/<br>/g, ' · ').replace(/<[^>]+>/g, '').replace(/&amp;/g, '&').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"');
  const L = [r.title, ''];
  for (const b of r.blocks) {
    if (b.p) { L.push(strip(b.p), ''); continue; }
    if (b.tiles) { L.push(b.tiles.map((t) => `${t.n} ${t.label} (${t.sub})`).join(' | '), ''); continue; }
    L.push(strip(b.title));
    if (b.table && !b.rows.length) L.push('- ' + b.empty);
    else L.push(...b.rows.map((x) => '- ' + (Array.isArray(x) ? x.map(strip).join(' | ') : strip(x))));
    if (b.more) L.push(`  …and ${b.more} more in the app`);
    L.push('');
  }
  L.push(`Open the app: ${APP_URL}`);
  return L.join('\n');
}

const report = kind === 'daily' ? daily(data) : weekly(data);

if (process.env.DRY_RUN === 'true') {
  writeFileSync('summary-preview.html', html(report));
  console.log(report.subject + '\n\n' + text(report));
  process.exit(0);
}

// ---------- recipients ----------
const split = (s) => String(s || '').split(/[\s,;]+/).map((x) => x.trim().toLowerCase()).filter((x) => /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x));
const fromDb = rcptFile ? JSON.parse(readFileSync(rcptFile, 'utf8') || '{}') : {};
const director = split(process.env.MAIL_TO_DIRECTOR).length ? split(process.env.MAIL_TO_DIRECTOR) : split((fromDb.director || []).join(','));
const ceo = split(process.env.MAIL_TO_CEO).length ? split(process.env.MAIL_TO_CEO) : split((fromDb.ceo || []).join(','));
const to = [...new Set(kind === 'weekly' || process.env.ONLY_DIRECTOR === 'true' ? director : [...director, ...ceo])];
console.log(`Recipients: ${director.length} Director, ${kind === 'weekly' || process.env.ONLY_DIRECTOR === 'true' ? 0 : ceo.length} CEO`);
if (!to.length) { console.log('::error::No email address found for the Director (set MAIL_TO_DIRECTOR or check the Users screen)'); process.exit(1); }

// ---------- send ----------
const user = (process.env.GMAIL_USER || '').trim();
// App passwords are 16 letters, often copied as "abcd efgh ijkl mnop" (with spaces or odd characters)
const rawPass = (process.env.GMAIL_APP_PASSWORD || '').trim();
const letters = rawPass.replace(/[^a-zA-Z]/g, '').toLowerCase();
const pass = letters.length === 16 ? letters : rawPass;
if (!user || !rawPass) {
  console.log('::error::Add the GMAIL_USER and GMAIL_APP_PASSWORD secrets');
  process.exit(1);
}
if (!user.includes('@')) console.log('::warning::GMAIL_USER should be the full Gmail address, e.g. name@gmail.com');
if (letters.length !== 16) console.log(`::warning::GMAIL_APP_PASSWORD has ${letters.length} letters; a Google app password has 16. Trying it anyway.`);
const nodemailer = (await import('nodemailer')).default;
const mailer = nodemailer.createTransport({ host: 'smtp.gmail.com', port: 465, secure: true, auth: { user, pass } });
try {
  // one email, everyone in Bcc, so nobody's address is shown to the others
  await mailer.sendMail({ from: `"SEPL PO Status" <${user}>`, to: user, bcc: to, subject: report.subject, text: text(report), html: html(report) });
  console.log(`Sent to ${to.length} recipient(s)`);
} catch (e) {
  console.log(`::error::Gmail did not accept the email (${e.responseCode || e.code || 'error'}). Check GMAIL_USER and GMAIL_APP_PASSWORD.`);
  process.exit(1);
}
