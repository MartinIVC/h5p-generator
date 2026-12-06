// ============================================================================
// chunker.js
// Extracción de texto completo y metadatos para ingesta / RAG (H5P-20 / H5P-31).
// Soporta: PDF, TXT, MD, CSV, DOCX, DOC, XLSX, XLS, PPTX, ODP, ODT, ODS, RTF.
// ============================================================================

const fs = require('fs');
const path = require('path');
const { PDFParse } = require('pdf-parse');
const mammoth = require('mammoth');
const WordExtractor = require('word-extractor');
const XLSX = require('xlsx');
const { parseOffice } = require('officeparser');

const SUPPORTED_EXTENSIONS = Object.freeze([
    '.pdf', '.txt', '.md', '.csv',
    '.docx', '.doc',
    '.xlsx', '.xls',
    '.pptx', '.odp', '.odt', '.ods', '.rtf'
]);

const INGESTION_LIMITS = Object.freeze({
    MAX_FILE_SIZE_MB: 50,
    MAX_FILE_BYTES: 50 * 1024 * 1024,
    MAX_DOCUMENT_TEXT_BYTES: 5 * 1024 * 1024,
    MAX_SESSION_DOCUMENTS: 20,
    MAX_SESSION_TEXT_BYTES: 20 * 1024 * 1024,
    MIN_READABLE_CHARS: 5
});

function createIngestionError(code, message) {
    const error = new Error(message);
    error.code = code;
    return error;
}

/**
 * Normaliza y limpia el texto extraído eliminando saltos de línea y espacios redundantes.
 * @param {string} text
 * @returns {string}
 */
function cleanText(text) {
    if (!text || typeof text !== 'string') return '';
    return text
        .replace(/\r\n/g, '\n')
        .replace(/\r/g, '\n')
        .replace(/\n{3,}/g, '\n\n')
        .replace(/[ \t]{2,}/g, ' ')
        .trim();
}

function decodeTextBufferWithEncoding(dataBuffer) {
    if (dataBuffer.length >= 3 && dataBuffer[0] === 0xef && dataBuffer[1] === 0xbb && dataBuffer[2] === 0xbf) {
        return { text: new TextDecoder('utf-8').decode(dataBuffer.subarray(3)), encoding: 'utf-8-bom' };
    }
    if (dataBuffer.length >= 2 && dataBuffer[0] === 0xff && dataBuffer[1] === 0xfe) {
        return { text: new TextDecoder('utf-16le').decode(dataBuffer.subarray(2)), encoding: 'utf-16le' };
    }
    if (dataBuffer.length >= 2 && dataBuffer[0] === 0xfe && dataBuffer[1] === 0xff) {
        return { text: new TextDecoder('utf-16be').decode(dataBuffer.subarray(2)), encoding: 'utf-16be' };
    }
    try {
        return { text: new TextDecoder('utf-8', { fatal: true }).decode(dataBuffer), encoding: 'utf-8' };
    } catch {
        return { text: new TextDecoder('windows-1252').decode(dataBuffer), encoding: 'windows-1252' };
    }
}

function assembleSections(entries) {
    const parts = [];
    const sections = [];
    let cursor = 0;

    for (const entry of entries) {
        const text = typeof entry.text === 'string' ? entry.text : '';
        if (text.length > 0) {
            if (parts.length > 0) cursor += 2; // separador "\n\n"
            const startOffset = cursor;
            const endOffset = startOffset + text.length;
            parts.push(text);
            cursor = endOffset;
            sections.push({
                kind: entry.kind,
                index: entry.index,
                label: entry.label,
                startOffset,
                endOffset,
                characterCount: text.length
            });
        } else {
            sections.push({
                kind: entry.kind,
                index: entry.index,
                label: entry.label,
                startOffset: cursor,
                endOffset: cursor,
                characterCount: 0
            });
        }
    }

    return {
        fullText: parts.join('\n\n'),
        sections
    };
}

function collectOfficeNodeText(node, depth = 0) {
    if (!node || typeof node !== 'object' || depth > 32) return '';
    const fragments = [];
    if (typeof node.text === 'string' && node.text.trim()) {
        fragments.push(node.text);
    }
    if (Array.isArray(node.children)) {
        for (const child of node.children) {
            const childText = collectOfficeNodeText(child, depth + 1);
            if (childText) fragments.push(childText);
        }
    }
    return fragments.join('\n');
}

/**
 * Extrae texto completo y metadatos estructurados desde un buffer.
 * Conserva páginas o secciones solo cuando el parser las entrega realmente (no inventa páginas).
 * @param {Buffer|Uint8Array} bytes
 * @param {string} filename
 * @param {object} [options={}]
 */
async function extractDocumentFromBuffer(bytes, filename, options = {}) {
    const safeName = typeof filename === 'string' ? path.basename(filename) : '';
    const ext = path.extname(safeName).toLowerCase();
    const dataBuffer = Buffer.isBuffer(bytes) ? bytes : Buffer.from(bytes || []);
    const config = typeof options === 'object' && options !== null ? options : {};

    const maxFileBytes = Number.isFinite(config.maxFileBytes)
        ? config.maxFileBytes
        : (Number.isFinite(config.maxFileSizeMb)
            ? config.maxFileSizeMb * 1024 * 1024
            : INGESTION_LIMITS.MAX_FILE_BYTES);

    if (dataBuffer.byteLength > maxFileBytes) {
        const limitMb = (maxFileBytes / (1024 * 1024)).toFixed(maxFileBytes < 1024 * 1024 ? 3 : 1);
        throw createIngestionError(
            'FILE_TOO_LARGE',
            `Archivo rechazado: El tamaño (${(dataBuffer.byteLength / (1024 * 1024)).toFixed(1)} MB) excede el máximo permitido de ${limitMb} MB.`
        );
    }

    let cleaned = '';
    let encoding = null;
    let numPages = null;
    let sections = [];

    switch (ext) {
        case '.txt':
        case '.md':
        case '.csv': {
            const decoded = decodeTextBufferWithEncoding(dataBuffer);
            encoding = decoded.encoding;
            cleaned = cleanText(decoded.text);
            break;
        }

        case '.pdf': {
            const parser = new PDFParse({ data: dataBuffer });
            try {
                const pdfData = await parser.getText();
                const reportedTotal = Number.isInteger(pdfData?.total) && pdfData.total > 0 ? pdfData.total : null;
                const rawPages = Array.isArray(pdfData?.pages) ? pdfData.pages : [];
                if (rawPages.length > 0) {
                    numPages = reportedTotal ?? rawPages.length;
                    const assembled = assembleSections(
                        rawPages.map((page, idx) => {
                            const pageNum = Number.isInteger(page?.num) && page.num > 0 ? page.num : idx + 1;
                            return {
                                kind: 'page',
                                index: pageNum,
                                label: `Página ${pageNum}`,
                                text: cleanText(page?.text || '')
                            };
                        })
                    );
                    cleaned = assembled.fullText;
                    sections = assembled.sections;
                } else {
                    numPages = reportedTotal;
                    cleaned = cleanText(pdfData?.text || '');
                }
            } finally {
                await parser.destroy();
            }
            break;
        }

        case '.docx': {
            const result = await mammoth.extractRawText({ buffer: dataBuffer });
            cleaned = cleanText(result?.value || '');
            break;
        }

        case '.doc': {
            const wordExtractor = new WordExtractor();
            const extracted = await wordExtractor.extract(dataBuffer);
            cleaned = cleanText(extracted?.getBody() || '');
            break;
        }

        case '.xlsx':
        case '.xls': {
            const workbook = XLSX.read(dataBuffer, { type: 'buffer' });
            const sheetEntries = [];
            for (const sheetName of workbook.SheetNames) {
                const sheet = workbook.Sheets[sheetName];
                const csvData = XLSX.utils.sheet_to_csv(sheet);
                if (csvData && csvData.trim()) {
                    sheetEntries.push({
                        kind: 'sheet',
                        index: sheetEntries.length + 1,
                        label: sheetName,
                        text: cleanText(`--- Hoja: ${sheetName} ---\n${csvData}`)
                    });
                }
            }
            const assembled = assembleSections(sheetEntries);
            cleaned = assembled.fullText;
            sections = assembled.sections;
            break;
        }

        case '.pptx':
        case '.odp':
        case '.odt':
        case '.ods':
        case '.rtf': {
            const officeDoc = await parseOffice(dataBuffer, { fileType: ext.slice(1) });
            const converted = await officeDoc.to('text');
            const fallbackText = cleanText(converted && converted.value ? converted.value : '');
            const sectionKind = (ext === '.pptx' || ext === '.odp') ? 'slide' : (ext === '.ods' ? 'sheet' : null);

            if (sectionKind && Array.isArray(officeDoc?.content)) {
                const matchingNodes = officeDoc.content.filter(node => node && node.type === sectionKind);
                if (matchingNodes.length > 0) {
                    const assembled = assembleSections(
                        matchingNodes.map((node, idx) => {
                            const defaultLabel = sectionKind === 'slide' ? `Diapositiva ${idx + 1}` : `Hoja ${idx + 1}`;
                            const rawLabel = node?.metadata?.sheetName || node?.metadata?.title || node?.name || defaultLabel;
                            return {
                                kind: sectionKind,
                                index: idx + 1,
                                label: String(rawLabel),
                                text: cleanText(collectOfficeNodeText(node))
                            };
                        })
                    );
                    if (assembled.fullText.length >= INGESTION_LIMITS.MIN_READABLE_CHARS) {
                        cleaned = assembled.fullText;
                        sections = assembled.sections;
                    } else {
                        cleaned = fallbackText;
                    }
                } else {
                    cleaned = fallbackText;
                }
            } else {
                cleaned = fallbackText;
            }
            break;
        }

        default:
            throw createIngestionError(
                'UNSUPPORTED_FORMAT',
                `Formato no soportado (${ext}). Formatos admitidos: PDF, Word (DOC/DOCX), Planillas (XLS/XLSX), Presentaciones (PPTX), OpenDocument (ODP/ODT/ODS) y Texto (TXT/MD/CSV/RTF).`
            );
    }

    if (cleaned.length < INGESTION_LIMITS.MIN_READABLE_CHARS) {
        throw createIngestionError(
            'UNREADABLE_DOCUMENT',
            `No se pudo extraer texto legible del archivo ${safeName}. Verifique que no sea un documento escaneado sólo como imagen o protegido con contraseña.`
        );
    }

    const byteLength = Buffer.byteLength(cleaned, 'utf8');
    const maxTextBytes = Number.isFinite(config.maxTextBytes)
        ? config.maxTextBytes
        : INGESTION_LIMITS.MAX_DOCUMENT_TEXT_BYTES;

    if (byteLength > maxTextBytes) {
        throw createIngestionError(
            'TEXT_TOO_LARGE',
            `El texto extraído de ${safeName} (${(byteLength / (1024 * 1024)).toFixed(2)} MiB UTF-8) supera el límite de ingesta por documento (${(maxTextBytes / (1024 * 1024)).toFixed(1)} MiB UTF-8).`
        );
    }

    return {
        fileName: safeName,
        extension: ext,
        encoding,
        fullText: cleaned,
        characterCount: cleaned.length,
        byteLength,
        sourceByteLength: dataBuffer.byteLength,
        numPages,
        sectionCount: sections.length,
        sections
    };
}

/**
 * Extrae texto completo y metadatos desde un archivo en disco.
 * @param {string} filePath
 * @param {object} [options={}]
 */
async function extractDocumentFromFile(filePath, options = {}) {
    const config = Object.assign({ maxFileSizeMb: INGESTION_LIMITS.MAX_FILE_SIZE_MB }, typeof options === 'object' && options !== null ? options : {});

    if (!fs.existsSync(filePath)) {
        throw createIngestionError('FILE_NOT_FOUND', `El archivo no existe en la ruta: ${filePath}`);
    }

    const stats = fs.statSync(filePath);
    const maxSizeBytes = Number.isFinite(config.maxFileBytes)
        ? config.maxFileBytes
        : config.maxFileSizeMb * 1024 * 1024;

    if (stats.size > maxSizeBytes) {
        throw createIngestionError(
            'FILE_TOO_LARGE',
            `Archivo rechazado: El tamaño (${(stats.size / (1024 * 1024)).toFixed(1)} MB) excede el máximo permitido de ${config.maxFileSizeMb} MB.`
        );
    }

    return extractDocumentFromBuffer(fs.readFileSync(filePath), path.basename(filePath), config);
}

/**
 * Compatibilidad: extrae únicamente el texto limpio desde un archivo.
 * @param {string} filePath
 * @param {object} [options={}]
 * @returns {Promise<string>}
 */
async function extractTextFromFile(filePath, options = {}) {
    const doc = await extractDocumentFromFile(filePath, options);
    return doc.fullText;
}

/**
 * Compatibilidad: extrae únicamente el texto limpio desde un buffer.
 * @param {Buffer|Uint8Array} bytes
 * @param {string} filename
 * @param {object} [options={}]
 * @returns {Promise<string>}
 */
async function extractTextFromBuffer(bytes, filename, options = {}) {
    const doc = await extractDocumentFromBuffer(bytes, filename, options);
    return doc.fullText;
}

module.exports = {
    extractDocumentFromFile,
    extractDocumentFromBuffer,
    extractTextFromFile,
    extractTextFromBuffer,
    cleanText,
    INGESTION_LIMITS,
    SUPPORTED_EXTENSIONS
};