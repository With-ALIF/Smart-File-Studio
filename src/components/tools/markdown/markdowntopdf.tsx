'use client';
import React from 'react';
import { markdownToBlocks, markdownToHtml, markdownToPlainText } from '../../../lib/markdown';
import { MarkdownTool, buildPdfBytes } from './markdowntoolbase';

export const MdToPdf: React.FC = () => (
    <MarkdownTool
        fileHint="Upload Markdown to convert to PDF"
        buttonLabel="Download PDF"
        outputLabel="PDF preview"
        getOutputText={markdownToPlainText}
        getOutputHtml={markdownToHtml}
        renderPreview={(text) => (
            <div dangerouslySetInnerHTML={{ __html: markdownToHtml(text) }} />
        )}
        onConvert={async (text, name) => {
            const blocks = markdownToBlocks(text);
            const doc = await buildPdfBytes(blocks, name);
            doc.save(`${name}.pdf`);
        }}
    />
);
