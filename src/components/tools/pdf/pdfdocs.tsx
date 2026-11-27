'use client';
import React from 'react';
import { downloadFile, readFileAsArrayBuffer } from '../../../lib/utils';
import { markdownPagesToDocxBlob } from '../../../lib/docx/docxBuilder';
import { useToast } from '../../../components/Toast';
import { PdfTextTool, extractPdfPagesForDoc } from './pdftext';

const renderPageToBase64Png = async (page: any, scale = 2): Promise<string> => {
    const viewport = page.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(viewport.width);
    canvas.height = Math.ceil(viewport.height);
    const context = canvas.getContext('2d');
    if (!context) throw new Error('Canvas context unavailable');
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, canvas.width, canvas.height);
    await page.render({ canvasContext: context, viewport }).promise;
    const dataUrl = canvas.toDataURL('image/png');
    return dataUrl.split(',')[1] ?? '';
};

const ocrPdfPages = async (file: File): Promise<{ pages: string[]; engine: string } | null> => {
    const buffer = await readFileAsArrayBuffer(file);
    const pdf = await window.pdfjsLib.getDocument({ data: buffer }).promise;
    const pages: string[] = [];
    let engine = 'ocr';

    for (let i = 1; i <= pdf.numPages; i++) {
        const page = await pdf.getPage(i);
        try {
            const base64Data = await renderPageToBase64Png(page, 2);
            const res = await fetch('/api/pdf-ocr', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ base64Data, mimeType: 'image/png' }),
            });
            if (res.status === 503) {
                return null;
            }
            if (!res.ok) {
                throw new Error(`OCR failed on page ${i}`);
            }
            const data = (await res.json()) as { markdown?: string; engine?: string };
            if (data.engine) engine = data.engine;
            pages.push(data.markdown ?? '');
        } finally {
            page.cleanup();
        }
    }

    return { pages, engine };
};

export const PdfToDocs: React.FC = () => {
    const { showToast } = useToast();

    return (
        <PdfTextTool
            hint="Upload a PDF to convert to editable DOCX (with Word equations)"
            buttonLabel="Download DOCX"
            onExtractFile={async (file, name) => {
                let ocrResult: { pages: string[]; engine: string } | null = null;
                let ocrError = '';
                try {
                    ocrResult = await ocrPdfPages(file);
                } catch (err) {
                    ocrError = err instanceof Error ? err.message : 'OCR failed';
                }

                if (ocrResult) {
                    const blob = await markdownPagesToDocxBlob(ocrResult.pages);
                    downloadFile(blob, `${name}.docx`);
                    return;
                }

                showToast(
                    ocrError
                        ? 'Equation OCR API unavailable; exported standard DOCX.'
                        : 'Equation OCR API not configured; using standard text extraction.',
                    'error',
                );
                const pages = await extractPdfPagesForDoc(file);
                const fallbackMd = pages.map((p) => p.text || '');
                const blob = await markdownPagesToDocxBlob(fallbackMd);
                downloadFile(blob, `${name}.docx`);
            }}
        />
    );
};
