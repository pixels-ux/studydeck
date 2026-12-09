import JSZip from 'jszip'
import mammoth from 'mammoth'
import { extractText } from 'unpdf'

/** Files the library can read without the student copying text by hand. */
export type DocumentKind = 'pdf' | 'docx' | 'text' | 'pptx'

const TEXT_TYPES = new Set([
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/x-markdown',
])

/** The extension wins, then the content type the browser reported. */
export function documentKind(
  name: string,
  contentType = '',
): DocumentKind | 'doc' | null {
  const extension = name.toLowerCase().split('.').pop() ?? ''
  if (extension === 'pdf') return 'pdf'
  if (extension === 'docx') return 'docx'
  if (extension === 'doc') return 'doc'
  if (extension === 'pptx') return 'pptx'
  if (['txt', 'md', 'markdown', 'csv'].includes(extension)) return 'text'
  const type = contentType.split(';')[0]!.trim().toLowerCase()
  if (type === 'application/pdf') return 'pdf'
  if (type.includes('wordprocessingml')) return 'docx'
  if (type.includes('presentationml')) return 'pptx'
  if (TEXT_TYPES.has(type)) return 'text'
  return null
}

/** Line breaks and spare blank lines only: the words are left alone. */
export function tidyText(raw: string): string {
  return raw
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

async function readPdf(bytes: Uint8Array): Promise<string> {
  const { text } = await extractText(bytes, { mergePages: true })
  return text
}

async function readDocx(bytes: Uint8Array): Promise<string> {
  const result = await mammoth.extractRawText({
    buffer: Buffer.from(bytes) as unknown as Buffer,
  })
  return result.value
}

/** A deck whose zip holds no slide text the library can use. */
export class UnreadableDeckError extends Error {
  constructor() {
    super('That file is not a readable PowerPoint deck.')
  }
}

const SLIDE_PATH = /^ppt\/slides\/slide(\d+)\.xml$/

/** A slide is one line per paragraph, and the runs in a paragraph join up. */
function slideText(xml: string): string {
  return xml
    .split('</a:p>')
    .map((paragraph) =>
      [...paragraph.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)]
        .map((match) => unescapeXml(match[1]!))
        .join(''),
    )
    .filter((line) => line.trim().length > 0)
    .join('\n')
}

function unescapeXml(value: string): string {
  return value
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code: string) => String.fromCodePoint(Number(code)))
    .replace(/&amp;/g, '&')
}

/**
 * Word reads .docx only, so a deck is read from its own zip: each slide is
 * text runs inside `a:t` elements, in the order the slide files are numbered.
 */
async function readPptx(bytes: Uint8Array): Promise<string> {
  let zip: JSZip
  try {
    zip = await JSZip.loadAsync(bytes)
  } catch {
    throw new UnreadableDeckError()
  }
  const slides = Object.keys(zip.files)
    .map((name) => ({ name, number: Number(SLIDE_PATH.exec(name)?.[1] ?? NaN) }))
    .filter((entry) => Number.isFinite(entry.number))
    .sort((left, right) => left.number - right.number)
  if (slides.length === 0) throw new UnreadableDeckError()

  const parts: string[] = []
  for (const slide of slides) {
    try {
      const xml = await zip.files[slide.name]!.async('string')
      const text = slideText(xml)
      if (text) parts.push(text)
    } catch {
      throw new UnreadableDeckError()
    }
  }
  if (parts.length === 0) throw new UnreadableDeckError()
  // A blank line between slides shows where one deck slide ends.
  return parts.join('\n\n')
}

/**
 * Text from a PDF, Word document, PowerPoint deck or plain text file. A PDF
 * that is only pictures has no text layer, so that case reports itself instead
 * of saving an empty item.
 */
export async function extractDocument(
  bytes: Uint8Array,
  kind: DocumentKind,
): Promise<string> {
  const raw =
    kind === 'pdf'
      ? await readPdf(bytes)
      : kind === 'docx'
        ? await readDocx(bytes)
        : kind === 'pptx'
          ? await readPptx(bytes)
          : new TextDecoder().decode(bytes)
  return tidyText(raw)
}
