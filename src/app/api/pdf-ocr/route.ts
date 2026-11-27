import { GoogleGenAI } from '@google/genai';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const OCR_PROMPT = `You are a high-precision document and mathematical OCR engine.
Transcribe the provided PDF page image into clean Markdown with LaTeX equations.

STRICT RULES:
1. Preserve document structure accurately:
   - Use #, ##, ### for headings
   - Use standard paragraphs, bullet lists (- ), numbered lists (1. ), blockquotes (> ), and Markdown tables (| ... |)
2. Mathematical Equations (CRITICAL):
   - Convert ALL mathematical equations, formulas, variables, fractions, integrals, summations, matrices, Greek symbols, superscripts, and subscripts into valid LaTeX.
   - Use $...$ for inline math (e.g. $f(x) = x^2$, $\\alpha + \\beta$).
   - Use $$...$$ on its own line for standalone/display equations (e.g. $$\\int_{0}^{3} x^2\\,dx = 9$$).
   - For matrices, use \\begin{pmatrix} ... \\end{pmatrix} or \\begin{bmatrix} ... \\end{bmatrix}.
   - Do NOT put markdown bold (**) or italics (*) inside $...$ or $$...$$.
3. Output ONLY the transcribed Markdown + LaTeX content. Do NOT add explanations, commentary, or code fences around the whole output.`;

async function runMathpixOcr(base64Data: string, mimeType: string): Promise<string | null> {
    const appId = process.env.MATHPIX_APP_ID;
    const appKey = process.env.MATHPIX_APP_KEY;
    if (!appId || !appKey) return null;

    const response = await fetch('https://api.mathpix.com/v3/text', {
        method: 'POST',
        headers: {
            'Content-Type': 'application/json',
            app_id: appId,
            app_key: appKey,
        },
        body: JSON.stringify({
            src: `data:${mimeType};base64,${base64Data}`,
            formats: ['text'],
            data_options: {
                include_asciimath: false,
                include_latex: true,
            },
            math_inline_delimiters: ['$', '$'],
            math_display_delimiters: ['$$', '$$'],
        }),
    });

    if (!response.ok) {
        throw new Error(`Mathpix OCR failed with status ${response.status}`);
    }

    const data = (await response.json()) as { text?: string; error?: string };
    if (data.error) {
        throw new Error(data.error);
    }
    return data.text?.trim() ?? '';
}

export async function POST(request: Request) {
    let payload: { base64Data?: unknown; mimeType?: unknown };
    try {
        payload = await request.json();
    } catch {
        return Response.json({ error: 'Invalid JSON body.' }, { status: 400 });
    }

    const base64Data = typeof payload.base64Data === 'string' ? payload.base64Data : '';
    const mimeType = typeof payload.mimeType === 'string' ? payload.mimeType : 'image/png';

    if (!base64Data) {
        return Response.json({ error: 'Image data is required.' }, { status: 400 });
    }

    // 1. Prefer Mathpix OCR if configured
    if (process.env.MATHPIX_APP_ID && process.env.MATHPIX_APP_KEY) {
        try {
            const markdown = await runMathpixOcr(base64Data, mimeType);
            if (markdown !== null) {
                return Response.json({ markdown, engine: 'mathpix' });
            }
        } catch (err) {
            console.error('Mathpix OCR error:', err);
        }
    }

    // 2. Fallback to Gemini Vision OCR (uses API_KEY already configured for /api/gemini)
    const apiKey = process.env.API_KEY;
    if (!apiKey) {
        return Response.json(
            { error: 'OCR_NOT_CONFIGURED' },
            { status: 503 },
        );
    }

    try {
        const ai = new GoogleGenAI({ apiKey });
        const response = await ai.models.generateContent({
            model: 'gemini-2.5-flash',
            contents: {
                parts: [
                    { inlineData: { data: base64Data, mimeType } },
                    { text: OCR_PROMPT },
                ],
            },
        });

        const markdown = (response.text ?? '')
            .replace(/^```(?:markdown|md)?\s*\n?/i, '')
            .replace(/\n?```\s*$/, '')
            .trim();

        return Response.json({ markdown, engine: 'gemini' });
    } catch (error) {
        console.error('Gemini PDF OCR Error:', error);
        const msg = error instanceof Error ? error.message : 'Failed to recognize equations from PDF page.';
        return Response.json({ error: msg }, { status: 502 });
    }
}
