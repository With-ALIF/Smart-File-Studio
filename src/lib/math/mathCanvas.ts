'use client';

const SCALE = 3;

export interface MathImage {
    dataUrl: string;
    alias: string;
    wPt: number;
    hPt: number;
    verticalAlignPt: number;
}

interface MathJaxGlobal {
    tex2svg?: (expr: string, options?: { display?: boolean }) => HTMLElement;
    startup?: { promise?: Promise<void> };
    svg?: { fontCache?: string };
}

let mjPromise: Promise<MathJaxGlobal> | null = null;

const ensureMathJax = (): Promise<MathJaxGlobal> => {
    if (mjPromise) return mjPromise;
    mjPromise = new Promise<MathJaxGlobal>((resolve, reject) => {
        const win = window as unknown as { MathJax?: MathJaxGlobal };
        if (win.MathJax?.tex2svg) {
            resolve(win.MathJax);
            return;
        }

        win.MathJax = {
            svg: { fontCache: 'none' },
            startup: { typeset: false },
        } as unknown as MathJaxGlobal;

        const script = document.createElement('script');
        script.src = '/mathjax/tex-svg-full.js';
        script.async = true;
        script.onload = async () => {
            try {
                if (win.MathJax?.startup?.promise) {
                    await win.MathJax.startup.promise;
                }
                if (!win.MathJax?.tex2svg) {
                    reject(new Error('MathJax tex2svg unavailable'));
                    return;
                }
                resolve(win.MathJax);
            } catch (err) {
                reject(err);
            }
        };
        script.onerror = () => reject(new Error('Failed to load MathJax script'));
        document.head.appendChild(script);
    }).catch((err) => {
        mjPromise = null;
        throw err;
    });
    return mjPromise;
};

const mathCache = new Map<string, MathImage>();
let nextMathAlias = 1;

export const clearMathCache = (): void => {
    mathCache.clear();
    nextMathAlias = 1;
};

const cacheKeyFor = (
    expr: string,
    display: boolean,
    sizePt: number,
    color: [number, number, number],
): string => `${display ? 'd' : 'i'}|${sizePt}|${color.join(',')}|${expr}`;

export const getCachedMathImage = (
    expr: string,
    display: boolean,
    sizePt: number,
    color: [number, number, number],
): MathImage | undefined => mathCache.get(cacheKeyFor(expr, display, sizePt, color));

const parseExAttr = (svgTag: string, attr: string): number => {
    const match = svgTag.match(new RegExp(`${attr}="([\\d.+-]+)ex"`));
    return match ? parseFloat(match[1]) : 0;
};

const parseVerticalAlignEx = (svgTag: string): number => {
    const match = svgTag.match(/vertical-align:\s*([\d.+-]+)ex/);
    return match ? parseFloat(match[1]) : 0;
};

const svgToPng = (svgMarkup: string, wPx: number, hPx: number): Promise<string> =>
    new Promise((resolve, reject) => {
        const img = new Image();
        img.onload = () => {
            const canvas = document.createElement('canvas');
            canvas.width = Math.max(1, wPx);
            canvas.height = Math.max(1, hPx);
            const ctx = canvas.getContext('2d');
            if (!ctx) {
                reject(new Error('Could not create canvas context'));
                return;
            }
            ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
            resolve(canvas.toDataURL('image/png'));
        };
        img.onerror = () => reject(new Error('Failed to load math SVG'));
        img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svgMarkup)}`;
    });

export const renderMathImage = async (
    expr: string,
    display: boolean,
    sizePt: number,
    color: [number, number, number],
): Promise<MathImage | null> => {
    if (typeof document === 'undefined' || !expr.trim()) return null;

    const key = cacheKeyFor(expr, display, sizePt, color);
    const existing = mathCache.get(key);
    if (existing) return existing;

    try {
        const mj = await ensureMathJax();
        const node = mj.tex2svg!(expr, { display });
        const svgEl = node.querySelector('svg');
        if (!svgEl) return null;

        let svgMarkup = svgEl.outerHTML;
        const openTagEnd = svgMarkup.indexOf('>');
        const openTag = openTagEnd >= 0 ? svgMarkup.slice(0, openTagEnd + 1) : svgMarkup;

        const exInPt = sizePt * 0.45;
        const wEx = parseExAttr(openTag, 'width');
        const hEx = parseExAttr(openTag, 'height');
        const vaEx = parseVerticalAlignEx(openTag);

        const wPt = Math.max(1, wEx * exInPt);
        const hPt = Math.max(1, hEx * exInPt);
        const verticalAlignPt = vaEx * exInPt;

        const wPx = Math.max(1, Math.ceil(wPt * SCALE));
        const hPx = Math.max(1, Math.ceil(hPt * SCALE));
        const rgb = `rgb(${color[0]},${color[1]},${color[2]})`;

        svgMarkup = svgMarkup
            .replace(/currentColor/g, rgb)
            .replace(/width="[^"]+"/, `width="${wPx}"`)
            .replace(/height="[^"]+"/, `height="${hPx}"`);

        const dataUrl = await svgToPng(svgMarkup, wPx, hPx);
        const result: MathImage = {
            dataUrl,
            alias: `math_${nextMathAlias++}`,
            wPt,
            hPt,
            verticalAlignPt,
        };
        mathCache.set(key, result);
        return result;
    } catch (err) {
        console.error('Failed to render math expression:', expr, err);
        return null;
    }
};
