import PizZip from 'pizzip';
import { DOMParser, XMLSerializer, type Element } from '@xmldom/xmldom';

type Detail = {
  kegiatan: string;
  volume: number;
  satuan: string;
  bebanAnggaran: string;
  tglSelesai: string;
};
type Attachment = {
  name: string;
  number: string;
  year: number;
  date: string;
} & (
  | {
      kind: 'SPK';
      total: number;
      words: string;
      rows: (Detail & {
        jangkaWaktu: string;
        unitCost: number;
        totalCost: number;
      })[];
    }
  | { kind: 'BAST'; rows: Detail[] }
);

const ns = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main';
const elements = (node: Element, tag: string) =>
  Array.from(node.getElementsByTagNameNS(ns, tag));
function put(cell: Element, value: string | number, formula?: string) {
  const doc = cell.ownerDocument!;
  cell.textContent = '';
  const append = (tag: string, text: string) => {
    const part = doc.createElementNS(ns, 'x:' + tag);
    part.textContent = text;
    cell.appendChild(part);
    return part;
  };
  if (typeof value === 'number') {
    cell.setAttribute('t', 'n');
    if (formula) append('f', formula);
    append('v', String(value));
  } else {
    // User-supplied names, units and budget codes must always be literal text.
    cell.setAttribute('t', 'inlineStr');
    const inline = append('is', '');
    const text = doc.createElementNS(ns, 'x:t');
    text.textContent = String(value ?? '').replace(
      /[\x00-\x08\x0B\x0C\x0E-\x1F]/g,
      '',
    );
    inline.appendChild(text);
  }
}

// Keep the native template's styles, merged headings and A4 layout.
// The download is a snapshot. The manual input sheet belongs to the blank template only.
export function renderMonthlyAttachment(template: Buffer, input: Attachment) {
  const zip = new PizZip(template);
  const parse = (path: string) =>
    new DOMParser().parseFromString(
      zip.file(path)!.asText().trimStart(),
      'application/xml',
    ).documentElement!;
  const save = (path: string, root: Element) =>
    zip.file(path, new XMLSerializer().serializeToString(root));
  const book = parse('xl/workbook.xml');
  const [main, manual] = elements(book, 'sheet');
  main.setAttribute('name', 'Lampiran ' + input.kind);
  manual.parentNode!.removeChild(manual);
  save('xl/workbook.xml', book);
  const extra = '/xl/worksheets/sheet2.xml';
  for (const [path, attr] of [
    ['xl/_rels/workbook.xml.rels', 'Target'],
    ['[Content_Types].xml', 'PartName'],
  ]) {
    const root = parse(path);
    for (const item of Array.from(root.getElementsByTagName('*'))) {
      if (item.getAttribute(attr)?.replace(/^\//, '') === extra.slice(1))
        item.parentNode!.removeChild(item);
    }
    save(path, root);
  }
  zip.remove(extra.slice(1));
  // Use black for final values instead of the red example text.
  const styles = parse('xl/styles.xml');
  for (const color of elements(elements(styles, 'fonts')[0], 'color')) {
    if (color.getAttribute('rgb') === 'FFFF0000')
      color.setAttribute('rgb', 'FF000000');
  }
  save('xl/styles.xml', styles);
  const path = 'xl/worksheets/sheet1.xml';
  // The BAST template has hundreds of empty, preformatted rows.
  const sheet = parse(path);
  const body = elements(sheet, 'sheetData')[0];
  const rows = elements(body, 'row');
  const prototype = rows.find((r) => r.getAttribute('r') === '11')!;
  const footer = rows.find((r) => r.getAttribute('r') === '12')!;
  for (const row of rows)
    if (Number(row.getAttribute('r')) >= 11) body.removeChild(row);
  const cells = new Map(
    elements(body, 'c').map((c) => [c.getAttribute('r'), c]),
  );
  const spk = input.kind === 'SPK';
  const title = cells.get(spk ? 'F2' : 'D2')!;
  const caption = elements(title, 'v')[0]?.textContent;
  if (!caption?.includes('____'))
    throw new Error('Judul template lampiran tidak sesuai');
  put(title, caption.replace('____', String(input.year)));
  put(cells.get(spk ? 'G3' : 'E3')!, input.number);
  put(cells.get('A2')!, 'Mitra: ' + input.name);
  put(cells.get('A3')!, 'Tanggal: ' + input.date);
  const merges = elements(sheet, 'mergeCells')[0];
  if (spk) {
    for (const ref of ['A2:E2', 'A3:E3']) {
      const m = sheet.ownerDocument!.createElementNS(ns, 'x:mergeCell');
      m.setAttribute('ref', ref);
      merges.appendChild(m);
    }
  }
  if (!spk)
    elements(merges, 'mergeCell')
      .find((m) => m.getAttribute('ref') === 'B3:C3')!
      .setAttribute('ref', 'A3:C3');
  merges.setAttribute('count', String(elements(merges, 'mergeCell').length));
  function addRow(model: Element, n: number) {
    const row = model.cloneNode(true) as Element;
    row.setAttribute('r', String(n));
    const list = elements(row, 'c');
    for (const c of list) {
      const col = c.getAttribute('r')!.replace(/\d+$/, '');
      if (col > (spk ? 'H' : 'F')) row.removeChild(c);
      else c.setAttribute('r', col + n);
    }
    body.appendChild(row);
    return list;
  }
  input.rows.forEach((r, i) => {
    const n = 11 + i;
    const list = addRow(prototype, n);
    const row = list[0].parentNode as Element;
    const lines = Math.ceil(String(r.kegiatan).length / 23);
    row.setAttribute(
      'ht',
      String(
        Math.min(409, Math.max(Number(row.getAttribute('ht')), lines * 17 + 6)),
      ),
    );
    const values = [
      i + 1,
      r.kegiatan,
      input.kind === 'SPK' ? input.rows[i].jangkaWaktu : r.tglSelesai,
      r.volume,
      r.satuan,
    ];
    if (input.kind === 'SPK')
      values.push(input.rows[i].unitCost, input.rows[i].totalCost);
    values.push(r.bebanAnggaran);
    values.forEach((v, j) => put(list[j], v));
  });
  const last = 10 + input.rows.length;
  if (input.kind === 'SPK') {
    const total = addRow(footer, last + 1);
    put(total[0], 'Terbilang : ' + input.words);
    put(total[6], input.total, 'SUM(G11:G' + last + ')');
    elements(merges, 'mergeCell')
      .find((m) => m.getAttribute('ref') === 'A12:F12')!
      .setAttribute('ref', 'A' + (last + 1) + ':F' + (last + 1));
  }
  const setup = elements(sheet, 'pageSetup')[0];
  setup.removeAttribute('scale');
  setup.setAttribute('fitToWidth', '1');
  setup.setAttribute('fitToHeight', '0');
  const props = sheet.ownerDocument!.createElementNS(ns, 'x:sheetPr');
  const fit = sheet.ownerDocument!.createElementNS(ns, 'x:pageSetUpPr');
  fit.setAttribute('fitToPage', '1');
  props.appendChild(fit);
  sheet.insertBefore(props, sheet.firstChild);
  save(path, sheet);
  return zip.generate({ type: 'nodebuffer', compression: 'DEFLATE' }) as Buffer;
}
