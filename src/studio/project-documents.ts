import { Document, HeadingLevel, Packer, Paragraph, Tab, TextRun } from 'docx';
import { zipSync, type Zippable } from 'fflate';
import type { Manuscript, Project } from './store';

const encoder = new TextEncoder();

function filenamePart(value: string) {
  return value.normalize('NFC').replace(/[<>:"/\\|?*\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, '_').trim().replace(/^[. ]+|[. ]+$/g, '');
}

function fit(value: string, bytes: number) {
  let result = '';
  for (const letter of value) {
    bytes -= encoder.encode(letter).length;
    if (bytes < 0) break;
    result += letter;
  }
  return result.trimEnd().replace(/[. ]+$/g, '');
}

function episodeName(project: string, title: string, pen: string, counter: number) {
  const suffix = counter > 1 ? ` (${counter})` : '';
  const join = (a: string, b: string, c: string) => `${a}, ${b}${suffix}${c ? `, ${c}` : ''}.docx`;
  const full = join(project, title, pen);
  return encoder.encode(full).length <= 235 ? full : join(fit(project, 65), fit(title, 93), fit(pen, 59));
}

function xmlText(value: string) {
  // Keep tabs and line breaks but never include characters disallowed by XML 1.0.
  return value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff\ufffe\uffff]/gu, '');
}

export async function projectDocumentZip(project: Project, writings: Manuscript[], penName: string, signal: AbortSignal) {
  const projectName = filenamePart(project.title) || '프로젝트';
  const pen = filenamePart(penName);
  const zipName = fit(projectName, 180);
  const entries: Zippable = Object.create(null);
  const names = new Set<string>();
  const nextSuffix = new Map<string, number>();
  const ordered = [...writings].sort((a, b) => a.title.localeCompare(b.title, 'ko', { numeric: true }) || a.id.localeCompare(b.id));
  for (const writing of ordered) {
    signal.throwIfAborted();
    const title = filenamePart(writing.title) || '제목 없는 글';
    const key = episodeName(projectName, title, pen, 1).toLowerCase();
    let n = nextSuffix.get(key) ?? 1;
    let filename = episodeName(projectName, title, pen, n);
    while (names.has(filename.toLowerCase())) filename = episodeName(projectName, title, pen, ++n);
    names.add(filename.toLowerCase());
    nextSuffix.set(key, n + 1);

    const body = xmlText(writing.body).split(/\r\n|\r|\n/).map(line => new Paragraph({
      children: [new TextRun({ children: line.split('\t').flatMap((text, i) => i ? [new Tab(), text] : [text]) })],
    }));
    const doc = new Document({
      title: xmlText(writing.title), ...(penName ? { creator: xmlText(penName) } : {}),
      styles: { default: { document: { run: { font: 'Malgun Gothic', size: 22 }, paragraph: { spacing: { line: 340, after: 0 } } } } },
      sections: [{ children: [
        new Paragraph({ text: xmlText(writing.title), heading: HeadingLevel.TITLE, spacing: { after: 240 } }),
        ...body,
      ] }],
    });
    entries[filename] = new Uint8Array(await Packer.toArrayBuffer(doc));
  }
  signal.throwIfAborted();
  const safeZipName = /^(con|prn|aux|nul|com[1-9¹²³]|lpt[1-9¹²³])(?:\.|$)/i.test(zipName) ? `_${zipName}` : zipName;
  return { name: `${safeZipName}.zip`, blob: new Blob([zipSync(entries, { level: 0 })], { type: 'application/zip' }) };
}
