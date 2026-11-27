'use client';

import JSZip from 'jszip';
import katex from 'katex';
import { mml2omml } from 'mathml2omml';
import { markdownToBlocks, type MdBlock } from '../markdown';

const W_NS = 'http://schemas.openxmlformats.org/wordprocessingml/2006/main';
const M_NS = 'http://schemas.openxmlformats.org/officeDocument/2006/math';

const xmlEscape = (text: string): string =>
    text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&apos;');

/**
 * Convert a LaTeX expression to Word native OMML (<m:oMath>...</m:oMath>).
 * Uses KaTeX to produce clean MathML, then mathml2omml to produce OMML.
 */
export const latexToOmml = (latex: string, displayMode = false): string => {
    const trimmed = latex.trim();
    if (!trimmed) return '<m:oMath><m:r><m:t></m:t></m:r></m:oMath>';

    try {
        const rawHtml = katex.renderToString(trimmed, {
            output: 'mathml',
            displayMode,
            throwOnError: false,
            strict: false,
        });

        const mathMatch = rawHtml.match(/<math[\s\S]*<\/math>/);
        if (mathMatch) {
            const cleanedMml = mathMatch[0]
                .replace(/<annotation[\s\S]*?<\/annotation>/g, '')
                .replace(/<\/?semantics>/g, '')
                .replace(/<mstyle[^>]*>/g, '')
                .replace(/<\/mstyle>/g, '');

            const omml = mml2omml(cleanedMml);
            if (omml && omml.includes('<m:oMath')) {
                return omml
                    .replace(/\s+xmlns:m="[^"]*"/g, '')
                    .replace(/\s+xmlns:w="[^"]*"/g, '');
            }
        }
    } catch (err) {
        console.warn('OMML conversion fallback for:', trimmed, err);
    }

    return `<m:oMath><m:r><m:t xml:space="preserve">${xmlEscape(trimmed)}</m:t></m:r></m:oMath>`;
};

interface RunStyle {
    bold?: boolean;
    italic?: boolean;
    code?: boolean;
}

const makeTextRun = (text: string, style: RunStyle = {}): string => {
    const rPrParts: string[] = [];
    if (style.bold) rPrParts.push('<w:b/>');
    if (style.italic) rPrParts.push('<w:i/>');
    if (style.code) {
        rPrParts.push('<w:rFonts w:ascii="Consolas" w:hAnsi="Consolas"/>');
        rPrParts.push('<w:color w:val="78283C"/>');
    }
    const rPr = rPrParts.length ? `<w:rPr>${rPrParts.join('')}</w:rPr>` : '';
    return `<w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(text)}</w:t></w:r>`;
};

const INLINE_TOKEN_RE =
    /(\$\$[^$\n]+?\$\$)|(\$(?!\s)(?:\\.|[^$\\\n])+?(?<!\s)\$)|(`[^`\n]+`)|(\*\*[^*]+\*\*)|(__[^_]+__)|(\*[^*\n]+\*)|(_[^_\n]+_)|(\[([^\]]+)\]\(([^)\s]+)\))/g;

const inlineToWordXml = (input: string, baseStyle: RunStyle = {}): string => {
    const parts: string[] = [];
    let last = 0;

    INLINE_TOKEN_RE.lastIndex = 0;
    let match: RegExpExecArray | null;

    while ((match = INLINE_TOKEN_RE.exec(input)) !== null) {
        if (match.index > last) {
            parts.push(makeTextRun(input.slice(last, match.index), baseStyle));
        }
        last = match.index + match[0].length;

        if (match[1]) {
            parts.push(latexToOmml(match[1].slice(2, -2), true));
        } else if (match[2]) {
            parts.push(latexToOmml(match[2].slice(1, -1), false));
        } else if (match[3]) {
            parts.push(makeTextRun(match[3].slice(1, -1), { ...baseStyle, code: true }));
        } else if (match[4] || match[5]) {
            const strong = (match[4] ?? match[5]).slice(2, -2);
            parts.push(makeTextRun(strong, { ...baseStyle, bold: true }));
        } else if (match[6] || match[7]) {
            const em = (match[6] ?? match[7]).slice(1, -1);
            parts.push(makeTextRun(em, { ...baseStyle, italic: true }));
        } else if (match[8]) {
            parts.push(makeTextRun(match[9] ?? match[8], baseStyle));
        }
    }

    if (last < input.length) {
        parts.push(makeTextRun(input.slice(last), baseStyle));
    }

    return parts.join('');
};

const makeParagraph = (innerXml: string, pPrXml = ''): string => {
    const pPr = pPrXml ? `<w:pPr>${pPrXml}</w:pPr>` : '';
    return `<w:p>${pPr}${innerXml}</w:p>`;
};

const blockToWordXml = (block: MdBlock): string => {
    switch (block.type) {
        case 'heading': {
            const level = Math.min(Math.max(block.level, 1), 6);
            return makeParagraph(
                inlineToWordXml(block.text, { bold: true }),
                `<w:pStyle w:val="Heading${level}"/>`,
            );
        }

        case 'paragraph':
            return makeParagraph(inlineToWordXml(block.text));

        case 'math':
            return makeParagraph(
                `<m:oMathPara>${latexToOmml(block.text, true)}</m:oMathPara>`,
                '<w:jc w:val="center"/><w:spacing w:before="120" w:after="120"/>',
            );

        case 'quote':
            return makeParagraph(
                inlineToWordXml(block.text, { italic: true }),
                '<w:ind w:left="420"/><w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="0C66C2"/></w:pBdr>',
            );

        case 'list':
            return block.items
                .map((item, idx) => {
                    const prefix = block.ordered ? `${idx + 1}. ` : '• ';
                    return makeParagraph(
                        makeTextRun(prefix) + inlineToWordXml(item),
                        '<w:ind w:left="420" w:hanging="240"/>',
                    );
                })
                .join('');

        case 'code':
            return block.text
                .split('\n')
                .map((line) =>
                    makeParagraph(
                        makeTextRun(line || ' ', { code: true }),
                        '<w:shd w:val="clear" w:color="auto" w:fill="F6F7F9"/><w:spacing w:before="0" w:after="40"/>',
                    ),
                )
                .join('');

        case 'hr':
            return makeParagraph(
                '',
                '<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="CBD5E1"/></w:pBdr>',
            );

        case 'table': {
            const makeCell = (text: string, header: boolean) => {
                const shd = header ? '<w:shd w:val="clear" w:color="auto" w:fill="F1F5F9"/>' : '';
                return `<w:tc><w:tcPr>${shd}<w:tcMar><w:top w:w="80" w:type="dxa"/><w:bottom w:w="80" w:type="dxa"/><w:left w:w="120" w:type="dxa"/><w:right w:w="120" w:type="dxa"/></w:tcMar></w:tcPr>${makeParagraph(
                    inlineToWordXml(text, header ? { bold: true } : {}),
                )}</w:tc>`;
            };

            const headerRow = `<w:tr>${block.header.map((c) => makeCell(c, true)).join('')}</w:tr>`;
            const bodyRows = block.rows
                .map((row) => `<w:tr>${row.map((c) => makeCell(c, false)).join('')}</w:tr>`)
                .join('');

            return `<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:left w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:right w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="CBD5E1"/></w:tblBorders></w:tblPr>${headerRow}${bodyRows}</w:tbl>`;
        }
    }
};

const CONTENT_TYPES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
  <Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
  <Default Extension="xml" ContentType="application/xml"/>
  <Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
  <Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
</Types>`;

const RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
</Relationships>`;

const DOCUMENT_RELS_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
  <Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
</Relationships>`;

const STYLES_XML = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:styles xmlns:w="${W_NS}">
  <w:docDefaults>
    <w:rPrDefault>
      <w:rPr>
        <w:rFonts w:ascii="Calibri" w:hAnsi="Calibri" w:cs="Calibri"/>
        <w:sz w:val="22"/>
        <w:szCs w:val="22"/>
        <w:color w:val="1E293B"/>
      </w:rPr>
    </w:rPrDefault>
    <w:pPrDefault>
      <w:pPr>
        <w:spacing w:after="140" w:line="276" w:lineRule="auto"/>
      </w:pPr>
    </w:pPrDefault>
  </w:docDefaults>
  <w:style w:type="paragraph" w:default="1" w:styleId="Normal">
    <w:name w:val="Normal"/>
  </w:style>
  <w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="240" w:after="120"/></w:pPr><w:rPr><w:b/><w:sz w:val="40"/><w:szCs w:val="40"/><w:color w:val="0F172A"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading2"><w:name w:val="heading 2"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="200" w:after="100"/></w:pPr><w:rPr><w:b/><w:sz w:val="32"/><w:szCs w:val="32"/><w:color w:val="0F172A"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading3"><w:name w:val="heading 3"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:before="160" w:after="80"/></w:pPr><w:rPr><w:b/><w:sz w:val="26"/><w:szCs w:val="26"/><w:color w:val="0F172A"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading4"><w:name w:val="heading 4"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="24"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading5"><w:name w:val="heading 5"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="22"/></w:rPr></w:style>
  <w:style w:type="paragraph" w:styleId="Heading6"><w:name w:val="heading 6"/><w:basedOn w:val="Normal"/><w:rPr><w:b/><w:sz w:val="20"/></w:rPr></w:style>
</w:styles>`;

export const markdownPagesToDocxBlob = async (pagesMarkdown: string[]): Promise<Blob> => {
    const bodyParts: string[] = [];

    pagesMarkdown.forEach((md, pageIndex) => {
        if (pageIndex > 0) {
            bodyParts.push('<w:p><w:r><w:br w:type="page"/></w:r></w:p>');
        }
        const blocks = markdownToBlocks(md);
        for (const block of blocks) {
            bodyParts.push(blockToWordXml(block));
        }
    });

    const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<w:document xmlns:w="${W_NS}" xmlns:m="${M_NS}">
  <w:body>
    ${bodyParts.join('\n    ')}
    <w:sectPr>
      <w:pgSz w:w="11906" w:h="16838"/>
      <w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440" w:header="708" w:footer="708" w:gutter="0"/>
    </w:sectPr>
  </w:body>
</w:document>`;

    const zip = new JSZip();
    zip.file('[Content_Types].xml', CONTENT_TYPES_XML);
    zip.file('_rels/.rels', RELS_XML);
    zip.file('word/_rels/document.xml.rels', DOCUMENT_RELS_XML);
    zip.file('word/styles.xml', STYLES_XML);
    zip.file('word/document.xml', documentXml);

    return zip.generateAsync({
        type: 'blob',
        mimeType: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    });
};
