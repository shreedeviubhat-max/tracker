const fs = require('fs');
const path = require('path');
const pdfParse = require('pdf-parse');

async function extractDocumentText(filePath, mimeType) {
  try {
    if (!fs.existsSync(filePath)) {
      return '';
    }

    // PDF extraction
    if (mimeType === 'application/pdf' || filePath.toLowerCase().endsWith('.pdf')) {
      const dataBuffer = fs.readFileSync(filePath);
      const data = await pdfParse(dataBuffer);
      return (data.text || '').trim();
    }

    // Text-based files (txt, markdown, json, csv, code files, html)
    const textExtensions = ['.txt', '.md', '.markdown', '.json', '.csv', '.html', '.js', '.ts', '.py', '.log', '.xml'];
    const ext = path.extname(filePath).toLowerCase();

    if (textExtensions.includes(ext) || mimeType.startsWith('text/')) {
      const content = fs.readFileSync(filePath, 'utf-8');
      return content.trim();
    }

    // For images and other binary types without OCR installed, return empty string
    // IMPORTANT: "If a file has no description or extracted text, do not invent its contents."
    return '';
  } catch (err) {
    console.error('Error extracting text from file:', err.message);
    return '';
  }
}

module.exports = {
  extractDocumentText
};
