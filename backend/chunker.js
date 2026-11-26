// ============================================================================
// chunker.js
// Extracción de texto y preparación para RAG / Generación H5P.
// Soporta: PDF, TXT, MD, CSV, DOCX, DOC, XLSX, XLS, PPTX, ODP, ODT, ODS, RTF.
// ============================================================================

const fs = require('fs');
const path = require('path');
const { PDFParse } = require('pdf-parse');
const mammoth = require('mammoth');
const WordExtractor = require('word-extractor');
const XLSX = require('xlsx');
const { parseOffice } = require('officeparser');

/**
 * Normaliza y limpia el texto extraído eliminando saltos de línea y espacios redundantes.
 * @param {string} text
 * @returns {string}
 */
function cleanText(text) {
    if (!text || typeof text !== 'string') return '';
    return text
        .replace(/\r\n/g, '\n')       // Estandariza los saltos de línea al formato universal
        .replace(/\r/g, '\n')
        .replace(/\n{3,}/g, '\n\n')   // Si hay 3 o más saltos de línea seguidos, los reduce a 2
        .replace(/[ \t]{2,}/g, ' ')   // Si hay muchos espacios en blanco seguidos, deja solo 1
        .trim();                      // Borra espacios en blanco al inicio y al final
}

/**
 * Extrae texto de un archivo según su tipo.
 * @param {string} filePath - Ruta absoluta al archivo.
 * @param {object} [options={}] - Configuración opcional de extracción.
 * @returns {Promise<string>} Texto extraído y limpio.
 */
async function extractTextFromFile(filePath, options = {}) {
    const config = Object.assign({ maxFileSizeMb: 50 }, typeof options === 'object' ? options : {});

    // 1. Verificación de existencia del archivo
    if (!fs.existsSync(filePath)) {
        throw new Error(`El archivo no existe en la ruta: ${filePath}`);
    }

    // 2. Verificación de tamaño máximo físico (evita desbordamiento de memoria)
    const stats = fs.statSync(filePath);
    const maxSizeBytes = config.maxFileSizeMb * 1024 * 1024;
    if (stats.size > maxSizeBytes) {
        throw new Error(
            `Archivo rechazado: El tamaño (${(stats.size / (1024 * 1024)).toFixed(1)} MB) excede el máximo permitido de ${config.maxFileSizeMb} MB.`
        );
    }

    return extractTextFromBuffer(fs.readFileSync(filePath), path.basename(filePath));
}

function decodeTextBuffer(dataBuffer) {
    if (dataBuffer.length >= 3 && dataBuffer[0] === 0xef && dataBuffer[1] === 0xbb && dataBuffer[2] === 0xbf) {
        return new TextDecoder('utf-8').decode(dataBuffer.subarray(3));
    }
    if (dataBuffer.length >= 2 && dataBuffer[0] === 0xff && dataBuffer[1] === 0xfe) {
        return new TextDecoder('utf-16le').decode(dataBuffer.subarray(2));
    }
    if (dataBuffer.length >= 2 && dataBuffer[0] === 0xfe && dataBuffer[1] === 0xff) {
        return new TextDecoder('utf-16be').decode(dataBuffer.subarray(2));
    }
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(dataBuffer);
    } catch {
        return new TextDecoder('windows-1252').decode(dataBuffer);
    }
}

function sanitizeSectionTitle(value) {
    if (typeof value !== 'string') return null;
    const cleaned = value.replace(/[\x00-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim();
    return cleaned ? cleaned.slice(0, 160) : null;
}

function collectOfficeNodeText(node) {
    if (!node || typeof node !== 'object') return '';
    const parts = [];
    if (typeof node.text === 'string' && node.text.trim()) {
        parts.push(node.text);
    }
    if (Array.isArray(node.children) && node.children.length > 0) {
        const childTexts = node.children.map(collectOfficeNodeText).filter(Boolean);
        if (childTexts.length > 0) {
            const joiner = node.type === 'paragraph' || node.type === 'heading' || node.type === 'cell' ? '' : '\n';
            const joined = childTexts.join(joiner);
            // Evita duplicar texto cuando el parser puebla tanto node.text como children.
            if (!parts.length || joined.length > parts[0].length) {
                parts.length = 0;
                parts.push(joined);
            }
        }
    }
    if (Array.isArray(node.notes) && node.notes.length > 0) {
        const noteTexts = node.notes.map(collectOfficeNodeText).filter(Boolean);
        if (noteTexts.length > 0) parts.push(noteTexts.join('\n'));
    }
    return parts.join('\n');
}

function extractMarkdownSections(rawText) {
    const normalized = String(rawText || '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
    const lines = normalized.split('\n');
    const buckets = [];
    let currentSection = null;
    let currentLines = [];

    const flush = () => {
        const cleaned = cleanText(currentLines.join('\n'));
        if (cleaned) {
            buckets.push({ text: cleaned, page: null, section: currentSection });
        }
        currentLines = [];
    };

    for (const line of lines) {
        const headingMatch = line.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
        if (headingMatch) {
            flush();
            currentSection = sanitizeSectionTitle(headingMatch[1]);
        }
        currentLines.push(line);
    }
    flush();

    return buckets;
}

function extractOfficeSections(officeDoc, ext) {
    const content = Array.isArray(officeDoc?.content) ? officeDoc.content : [];
    if (content.length === 0) return [];

    if (ext === '.pptx' || ext === '.odp') {
        const slides = [];
        let fallbackIndex = 0;
        for (const node of content) {
            if (node?.type !== 'slide') continue;
            fallbackIndex++;
            const slideNum = Number.isInteger(node.metadata?.slideNumber) && node.metadata.slideNumber >= 1
                ? node.metadata.slideNumber
                : fallbackIndex;
            const slideText = cleanText(collectOfficeNodeText(node));
            if (slideText) {
                slides.push({ text: slideText, page: null, section: `Diapositiva ${slideNum}` });
            }
        }
        return slides;
    }

    if (ext === '.ods') {
        const sheets = [];
        for (const node of content) {
            if (node?.type !== 'sheet') continue;
            const sheetName = sanitizeSectionTitle(node.metadata?.sheetName);
            const sheetText = cleanText(collectOfficeNodeText(node));
            if (sheetText) {
                sheets.push({
                    text: sheetText,
                    page: null,
                    section: sheetName ? `Hoja: ${sheetName}` : null
                });
            }
        }
        return sheets;
    }

    if (ext === '.odt') {
        const sections = [];
        let currentSection = null;
        let buffer = [];
        const flush = () => {
            const text = cleanText(buffer.join('\n\n'));
            if (text) sections.push({ text, page: null, section: currentSection });
            buffer = [];
        };
        for (const node of content) {
            const nodeText = cleanText(collectOfficeNodeText(node));
            if (!nodeText) continue;
            if (node?.type === 'heading') {
                flush();
                currentSection = sanitizeSectionTitle(nodeText);
            }
            buffer.push(nodeText);
        }
        flush();
        if (sections.some(sec => sec.section)) return sections;
    }

    return [];
}

function finalizeSections(rawSections) {
    const sections = [];
    const parts = [];
    let cursor = 0;
    for (const entry of rawSections) {
        const cleaned = cleanText(entry.text);
        if (!cleaned) continue;
        if (parts.length > 0) cursor += 2; // separador '\n\n'
        const startOffset = cursor;
        const endOffset = startOffset + cleaned.length;
        parts.push(cleaned);
        sections.push({
            text: cleaned,
            page: Number.isInteger(entry.page) && entry.page >= 1 ? entry.page : null,
            section: sanitizeSectionTitle(entry.section),
            startOffset,
            endOffset
        });
        cursor = endOffset;
    }
    return {
        text: parts.join('\n\n'),
        sections
    };
}

/**
 * Extrae texto completo junto con metadatos estructurales reales del parser
 * (páginas reales en PDF, hojas en Excel/ODS, diapositivas en PPTX/ODP, encabezados en MD/ODT).
 * Nunca inventa números de página cuando el parser no los proporciona.
 * @param {Buffer|Uint8Array} bytes
 * @param {string} filename
 * @returns {Promise<{ text: string, sections: Array<{ text: string, page: number|null, section: string|null, startOffset: number, endOffset: number }>, metadata: { extension: string, charCount: number, pageCount: number|null, hasPageInfo: boolean, hasSectionInfo: boolean } }>}
 */
async function extractDocumentWithMetadata(bytes, filename) {
    const ext = path.extname(filename).toLowerCase();
    const dataBuffer = Buffer.from(bytes);
    let rawSections = [];
    let pdfTotalPages = null;

    // 3. Extracción según extensión de archivo
    switch (ext) {
        // --- Texto plano y Markdown ---
        case '.txt':
        case '.csv': {
            rawSections = [{ text: decodeTextBuffer(dataBuffer), page: null, section: null }];
            break;
        }

        case '.md': {
            const decoded = decodeTextBuffer(dataBuffer);
            rawSections = extractMarkdownSections(decoded);
            if (rawSections.length === 0) {
                rawSections = [{ text: decoded, page: null, section: null }];
            }
            break;
        }

        // --- Documentos PDF ---
        case '.pdf': {
            const parser = new PDFParse({ data: dataBuffer });
            try {
                const pdfData = await parser.getText();
                if (Number.isInteger(pdfData?.total) && pdfData.total >= 1) {
                    pdfTotalPages = pdfData.total;
                }
                if (Array.isArray(pdfData?.pages) && pdfData.pages.length > 0) {
                    rawSections = pdfData.pages.map(pageEntry => ({
                        text: typeof pageEntry?.text === 'string' ? pageEntry.text : '',
                        page: Number.isInteger(pageEntry?.num) && pageEntry.num >= 1 ? pageEntry.num : null,
                        section: null
                    }));
                } else {
                    rawSections = [{ text: pdfData?.text || '', page: null, section: null }];
                }
            } finally {
                await parser.destroy();
            }
            break;
        }

        // --- Word Moderno (.docx) ---
        case '.docx': {
            const result = await mammoth.extractRawText({ buffer: dataBuffer });
            rawSections = [{ text: result.value || '', page: null, section: null }];
            break;
        }

        // --- Word Clásico 97-2003 (.doc) ---
        case '.doc': {
            const wordExtractor = new WordExtractor();
            const extracted = await wordExtractor.extract(dataBuffer);
            rawSections = [{ text: extracted.getBody() || '', page: null, section: null }];
            break;
        }

        // --- Hojas de cálculo (.xlsx, .xls) ---
        case '.xlsx':
        case '.xls': {
            const workbook = XLSX.read(dataBuffer, { type: 'buffer' });
            rawSections = [];
            for (const sheetName of workbook.SheetNames) {
                const sheet = workbook.Sheets[sheetName];
                const csvData = XLSX.utils.sheet_to_csv(sheet);
                if (csvData && csvData.trim()) {
                    const label = sanitizeSectionTitle(sheetName);
                    rawSections.push({
                        text: `--- Hoja: ${sheetName} ---\n${csvData}`,
                        page: null,
                        section: label ? `Hoja: ${label}` : null
                    });
                }
            }
            break;
        }

        // --- Presentaciones y suites ofimáticas (.pptx, .odp, .odt, .ods, .rtf) ---
        case '.pptx':
        case '.odp':
        case '.odt':
        case '.ods':
        case '.rtf': {
            const officeDoc = await parseOffice(dataBuffer, { fileType: ext.slice(1) });
            const structured = extractOfficeSections(officeDoc, ext);
            if (structured.length > 0) {
                rawSections = structured;
            } else {
                const converted = await officeDoc.to('text');
                rawSections = [{ text: converted && converted.value ? converted.value : '', page: null, section: null }];
            }
            break;
        }

        default:
            throw new Error(
                `Formato no soportado (${ext}). Formatos admitidos: PDF, Word (DOC/DOCX), Planillas (XLS/XLSX), Presentaciones (PPTX), OpenDocument (ODP/ODT/ODS) y Texto (TXT/MD/CSV/RTF).`
            );
    }

    // 4. Limpieza, offsets exactos y normalización de secciones
    const { text: cleaned, sections } = finalizeSections(rawSections);

    // 5. Validación de legibilidad mínima (detecta archivos corruptos o imágenes vacías)
    if (cleaned.length < 5) {
        throw new Error(
            `No se pudo extraer texto legible del archivo ${path.basename(filename)}. Verifique que no sea un documento escaneado sólo como imagen o protegido con contraseña.`
        );
    }

    const hasPageInfo = sections.some(sec => sec.page !== null);
    const hasSectionInfo = sections.some(sec => sec.section !== null);

    return {
        text: cleaned,
        sections,
        metadata: {
            extension: ext.slice(1),
            charCount: cleaned.length,
            pageCount: hasPageInfo ? (pdfTotalPages || Math.max(...sections.map(sec => sec.page || 0))) : null,
            hasPageInfo,
            hasSectionInfo
        }
    };
}

async function extractTextFromBuffer(bytes, filename) {
    const result = await extractDocumentWithMetadata(bytes, filename);
    return result.text;
}

// ============================================================================
// EXPORTACIÓN DEL MÓDULO
// ============================================================================
module.exports = {
    extractTextFromFile,
    extractTextFromBuffer,
    extractDocumentWithMetadata,
    cleanText
};
