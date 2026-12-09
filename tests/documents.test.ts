import { expect, test } from 'bun:test'
import JSZip from 'jszip'
import { openDatabase } from '../src/node/sqlite'
import { createApp } from '../src/server/app'
import { documentKind, tidyText, extractDocument } from '../src/server/extract.ts'

function harness() {
  const app = createApp(openDatabase(':memory:'))
  const post = (
    name: string,
    body: string | Uint8Array,
    contentType = 'application/octet-stream',
  ) =>
    app.request(
      `http://localhost/api/library/extract?name=${encodeURIComponent(name)}`,
      {
        method: 'POST',
        headers: { Origin: 'http://localhost', 'Content-Type': contentType },
        body: body as unknown as BodyInit,
      },
    )
  return { post }
}

/** The smallest PDF with a real text layer, so extraction is not mocked. */
function simplePdf(text: string): Uint8Array {
  const escaped = text.replace(/([()\\])/g, '\\$1')
  const content = `BT /F1 18 Tf 20 150 Td (${escaped}) Tj ET`
  const bodies = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 1200 300] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${content.length} >>\nstream\n${content}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ]
  let pdf = '%PDF-1.4\n'
  const offsets: number[] = []
  bodies.forEach((body, index) => {
    offsets.push(pdf.length)
    pdf += `${index + 1} 0 obj\n${body}\nendobj\n`
  })
  const xref = pdf.length
  pdf += `xref\n0 ${bodies.length + 1}\n0000000000 65535 f \n`
  for (const offset of offsets)
    pdf += `${String(offset).padStart(10, '0')} 00000 n \n`
  pdf += `trailer\n<< /Size ${bodies.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`
  return new TextEncoder().encode(pdf)
}

/** A deck in the shape PowerPoint writes: zip parts plus slide text runs. */
async function realDeck(slides: string[]): Promise<Uint8Array> {
  const zip = new JSZip()
  const slideParts = slides.map((_, index) => index + 1)
  zip.file(
    '[Content_Types].xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/ppt/presentation.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml"/>
${slideParts
  .map(
    (number) =>
      `  <Override PartName="/ppt/slides/slide${number}.xml" ContentType="application/vnd.openxmlformats-officedocument.presentationml.slide+xml"/>`,
  )
  .join('\n')}
</Types>`,
  )
  zip.file(
    '_rels/.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="ppt/presentation.xml"/>
</Relationships>`,
  )
  zip.file(
    'ppt/_rels/presentation.xml.rels',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
${slideParts
  .map(
    (number) =>
      `  <Relationship Id="rId${number}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide${number}.xml"/>`,
  )
  .join('\n')}
</Relationships>`,
  )
  zip.file(
    'ppt/presentation.xml',
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">
  <p:sldIdLst>
${slideParts
  .map((number) => `    <p:sldId id="${255 + number}" r:id="rId${number}"/>`)
  .join('\n')}
  </p:sldIdLst>
  <p:sldSz cx="9144000" cy="6858000"/>
</p:presentation>`,
  )
  slides.forEach((text, index) => {
    zip.file(
      `ppt/slides/slide${index + 1}.xml`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">
  <p:cSld>
    <p:spTree>
      <p:sp>
        <p:txBody>
          <a:p>
            <a:r><a:t>${text}</a:t></a:r>
          </a:p>
        </p:txBody>
      </p:sp>
    </p:spTree>
  </p:cSld>
</p:sld>`,
    )
  })
  return new Uint8Array(await zip.generateAsync({ type: 'uint8array' }))
}

test('file kinds come from the extension, then the content type', () => {
  expect(documentKind('A.PDF')).toBe('pdf')
  expect(documentKind('chapter.docx')).toBe('docx')
  expect(documentKind('old.doc')).toBe('doc')
  expect(documentKind('notes.md')).toBe('text')
  expect(documentKind('slide.pptx')).toBe('pptx')
  expect(documentKind('download', 'application/pdf')).toBe('pdf')
  expect(
    documentKind(
      'download',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    ),
  ).toBe('docx')
  expect(
    documentKind(
      'download',
      'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    ),
  ).toBe('pptx')
  expect(documentKind('download', 'text/plain; charset=utf-8')).toBe('text')
  expect(documentKind('photo.jpg', 'image/jpeg')).toBeNull()
})

test('reading a file keeps the words and tidies the blank lines', () => {
  expect(tidyText('  Photosynthesis  \r\nhappens\r\n\r\n\r\nin chloroplasts.  ')).toBe(
    'Photosynthesis\nhappens\n\nin chloroplasts.',
  )
})

test('a text file becomes material ready to review', async () => {
  const { post } = harness()
  const response = await post(
    'chapter 5.txt',
    'Photosynthesis\n\nChlorophyll absorbs light.',
    'application/plain',
  )
  expect(response.status).toBe(200)
  const payload = (await response.json()) as {
    text: string
    truncated: boolean
    characters: number
  }
  expect(payload.text).toBe('Photosynthesis\n\nChlorophyll absorbs light.')
  expect(payload.truncated).toBe(false)
  expect(payload.characters).toBe(payload.text.length)
})

test('a PDF with a text layer is read, not guessed', async () => {
  const { post } = harness()
  const response = await post(
    'chapter.pdf',
    simplePdf('Photosynthesis happens in chloroplasts.'),
    'application/pdf',
  )
  expect(response.status).toBe(200)
  const payload = (await response.json()) as { text: string }
  expect(payload.text).toContain('Photosynthesis happens in chloroplasts.')
})

test('a real PowerPoint deck gives its slide text', async () => {
  const deck = await realDeck(['Hello from a real deck', 'Second slide'])
  const text = await extractDocument(deck, 'pptx', 'slide.pptx')
  expect(text).toBe('Hello from a real deck\n\nSecond slide')
})

test('a PowerPoint deck with a slide is accepted by the library', async () => {
  const { post } = harness()
  const response = await post(
    'chapter 4.pptx',
    await realDeck(['Photosynthesis happens in chloroplasts.']),
    'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  )
  expect(response.status).toBe(200)
  const payload = (await response.json()) as { text: string; characters: number }
  expect(payload.text).toBe('Photosynthesis happens in chloroplasts.')
  expect(payload.characters).toBeGreaterThan(0)
})

test('files that cannot be read say what to do instead', async () => {
  const { post } = harness()
  expect((await post('notes.exe', 'hello')).status).toBe(400)

  const doc = await post('old.doc', 'hello')
  expect(doc.status).toBe(400)
  expect(((await doc.json()) as { error: string }).error).toContain('.docx')

  const empty = await post('empty.txt', '', 'text/plain')
  expect(empty.status).toBe(400)
  expect(((await empty.json()) as { error: string }).error).toContain('empty')

  const broken = await post('broken.pdf', '%PDF-1.4 not really a pdf', 'application/pdf')
  expect(broken.status).toBe(400)
  expect((await broken.json()) as { error: string }).toMatchObject({
    error: expect.stringContaining('could not be read'),
  })

  const pptxRefused = await post('slide.pptx', 'not a real pptx')
  expect(pptxRefused.status).toBe(400)
  const pptxError = ((await pptxRefused.json()) as { error: string }).error
  expect(pptxError.toLowerCase()).toContain('powerpoint')

  const emptyDeck = await post('blank.pptx', await realDeck([]))
  expect(emptyDeck.status).toBe(400)
  expect(((await emptyDeck.json()) as { error: string }).error.toLowerCase()).toContain(
    'powerpoint',
  )
})
