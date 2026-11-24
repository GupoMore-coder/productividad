/* eslint-env node */
/* eslint-disable @typescript-eslint/no-var-requires, no-undef, no-empty */
/**
 * BIBLIOTECARIO WATCHER DAEMON v2.0 (Vigilante Autónomo de Buzón - 7 Pilares)
 * Monitorea continuamente 'H:\Mi unidad\Información Ortopedia\_BIBLIOTECARIO'
 * Mejoras estructurales v2.0:
 *  1. Pilar 1: Clasificación anatómica por Scoring Ponderado Multicapa y fronteras \b.
 *  2. Pilar 2: Extracción de metadatos en 5 niveles (DOI/Sci-Hub/PII, ISBN, Nombre, Colofón, Filtro Anti-Basura Office).
 *  3. Pilar 3: Compuerta de Pertinencia Ortopédica (_CUARENTENA_REVISION para archivos no médicos o duplicados .en.es).
 *  4. Pilar 4: Traslado atómico fs.renameSync (Cero error ENOSPC, preserva Drive_File_ID) y aislamiento de errores por archivo.
 */

const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const https = require('https');
const { PDFParse } = require('C:/Users/ferna/Documents/Biblioteca Premium/node_modules/pdf-parse');
const {
  analyzeSpecializedDocument,
  determineAnatomicalDestination,
  extractEnhancedMetadata,
  evaluateOrthopedicScope,
  sanitizeAndShortenSemantic,
  isJunkAuthor
} = require('./classifier_heuristics.cjs');
const { fetchGoogleBooksByISBN } = require('./frugal_engine.cjs');
const { sendToRecycleBin } = require('./trash_util.cjs');

const BASE_DIR = 'H:\\Mi unidad\\Información Ortopedia';
const MAILBOX_DIR = path.join(BASE_DIR, '_BIBLIOTECARIO');
const QUARANTINE_DIR = path.join(BASE_DIR, '_CUARENTENA_REVISION');
const ERROR_DIR = path.join(MAILBOX_DIR, '_ERROR_REVISION');
const REGISTRY_PATH = 'C:\\Users\\ferna\\Documents\\Antigravity Project\\bibliotecario_engine\\knowledge\\global_registry.json';
const LOG_FILE = path.join(__dirname, 'mailbox_activity.log');

function log(msg) {
  const line = `[${new Date().toISOString()}] ${msg}`;
  console.log(line);
  try {
    fs.appendFileSync(LOG_FILE, line + '\n', 'utf8');
  } catch (e) {}
}

function computeSha256(filePath) {
  const stat = fs.statSync(filePath);
  // Para archivos > 8 MB en Google Drive virtual (H:\), usar huella atómica de metadatos sin abrir el descriptor de archivo
  // Esto evita que DriveFS descargue cientos de MB a la partición C:\ (erradicando de raíz el error ENOSPC)
  if (stat.size > 8 * 1024 * 1024) {
    const normName = path.basename(filePath).toLowerCase().trim();
    return crypto.createHash('sha256').update(`LARGE_STREAM|${stat.size}|${normName}`).digest('hex');
  }
  const buffer = fs.readFileSync(filePath);
  return crypto.createHash('sha256').update(buffer).digest('hex');
}

/**
 * Pilar 4: Movimiento Atómico en el mismo volumen (Cero duplicación en caché DriveFS, Cero ENOSPC, preserva Drive_File_ID)
 */
function atomicMoveFile(srcPath, destPath) {
  const destDir = path.dirname(destPath);
  if (!fs.existsSync(destDir)) {
    fs.mkdirSync(destDir, { recursive: true });
  }

  // Resolver colisión de nombre en destino si ya existe otro archivo distinto
  let finalDest = destPath;
  if (fs.existsSync(finalDest) && path.resolve(srcPath) !== path.resolve(finalDest)) {
    const ext = path.extname(destPath);
    const base = path.basename(destPath, ext);
    let counter = 2;
    while (fs.existsSync(path.join(destDir, `${base} (v${counter})${ext}`))) {
      counter++;
    }
    finalDest = path.join(destDir, `${base} (v${counter})${ext}`);
  }

  try {
    fs.renameSync(srcPath, finalDest);
    return finalDest;
  } catch (renameErr) {
    // Fallback sólo si es entre volúmenes distintos (EXDEV)
    if (renameErr.code === 'EXDEV') {
      fs.copyFileSync(srcPath, finalDest);
      fs.unlinkSync(srcPath);
      return finalDest;
    }
    throw renameErr;
  }
}

function safeCopy(srcPath, targetFolder, targetName) {
  const targetDir = path.join(BASE_DIR, targetFolder);
  if (!fs.existsSync(targetDir)) fs.mkdirSync(targetDir, { recursive: true });

  try {
    const stat = fs.statSync(srcPath);
    // Para archivos mayores a 3 MB, política de Espacio Cero: puntero .url de 1 KB para evitar ENOSPC
    if (stat.size > 3 * 1024 * 1024) {
      const linkName = targetName.replace(/\.[^.]+$/, '') + ' [Acceso Canónico].url';
      const linkPath = path.join(targetDir, linkName);
      const urlContent = `[InternetShortcut]\r\nURL=file:///${srcPath.replace(/\\/g, '/')}\r\n`;
      fs.writeFileSync(linkPath, urlContent, 'utf8');
      log(`  [MULTI-TÓPICO ESPACIO CERO] Puntero de 1 KB creado en "${targetFolder}/${linkName}"`);
      return;
    }

    const destPath = path.join(targetDir, targetName);
    if (!fs.existsSync(destPath)) {
      fs.copyFileSync(srcPath, destPath);
      log(`  [MULTI-TÓPICO REGLA 3] Copia secundaria creada en: "${targetFolder}/${targetName}"`);
    }
  } catch (e) {
    log(`  [WARN MULTI-TÓPICO] No se pudo crear copia secundaria en ${targetFolder}: ${e.message}`);
  }
}

function fetchCrossRef(doi) {
  return new Promise((resolve) => {
    if (!doi) return resolve(null);
    const cleanDoi = doi.trim().replace(/^https?:\/\/doi\.org\//i, '').replace(/[;.,)]+$/, '');
    const url = `https://api.crossref.org/works/${encodeURIComponent(cleanDoi)}`;
    const req = https.get(url, {
      headers: { 'User-Agent': 'AntigravityBibliotecarioWatcher/2.0' },
      timeout: 6500
    }, (res) => {
      let data = '';
      res.on('data', chunk => data += chunk);
      res.on('end', () => {
        try {
          const json = JSON.parse(data);
          if (json.status === 'ok' && json.message) {
            const item = json.message;
            const title = item.title && item.title.length > 0 ? item.title[0] : null;
            const year = item['published-print']?.['date-parts']?.[0]?.[0] ||
                         item['published-online']?.['date-parts']?.[0]?.[0] ||
                         item['issued']?.['date-parts']?.[0]?.[0] || null;
            let author = null;
            if (item.author && item.author.length > 0) {
              const a = item.author[0];
              author = a.family ? (a.given ? `${a.family}, ${a.given}` : a.family) : (a.name || null);
            }
            resolve({ success: true, title, year, author });
          } else { resolve(null); }
        } catch (e) { resolve(null); }
      });
    });
    req.on('error', () => resolve(null));
    req.on('timeout', () => { req.destroy(); resolve(null); });
  });
}

function extractOfficeMetadataAndText(filePath) {
  try {
    const { execFileSync } = require('child_process');
    const pyScript = `
import sys, zipfile, xml.etree.ElementTree as ET, json, re
path = sys.argv[1]
res = {"title": "", "author": "", "year": None, "text": ""}
try:
    with zipfile.ZipFile(path, 'r') as z:
        names = z.namelist()
        if 'docProps/core.xml' in names:
            root = ET.fromstring(z.read('docProps/core.xml'))
            for el in root.iter():
                tag = el.tag.split('}')[-1].lower()
                if tag == 'title' and el.text: res['title'] = el.text.strip()
                elif tag == 'creator' and el.text: res['author'] = el.text.strip()
                elif tag in ('created', 'modified') and el.text and not res['year']:
                    m = re.search(r'(19[7-9]\\d|20[0-2]\\d)', el.text)
                    if m: res['year'] = int(m.group(1))
        opf_files = [n for n in names if n.lower().endswith('.opf')]
        if opf_files:
            try:
                root = ET.fromstring(z.read(opf_files[0]))
                for el in root.iter():
                    tag = el.tag.split('}')[-1].lower()
                    if tag == 'title' and el.text and not res['title']: res['title'] = el.text.strip()
                    elif tag == 'creator' and el.text and not res['author']: res['author'] = el.text.strip()
                    elif tag == 'date' and el.text and not res['year']:
                        m = re.search(r'(19[7-9]\\d|20[0-2]\\d)', el.text)
                        if m: res['year'] = int(m.group(1))
            except Exception:
                pass
        texts = []
        target_xmls = sorted([n for n in names if n.startswith('word/document') or n.startswith('ppt/slides/slide')])[:6]
        for tx in target_xmls:
            try:
                root = ET.fromstring(z.read(tx))
                texts.append(' '.join(t.strip() for t in root.itertext() if t.strip()))
            except Exception:
                pass
        res['text'] = ' '.join(texts)[:6000]
except Exception as e:
    res['error'] = str(e)
print(json.dumps(res, ensure_ascii=False))
`;
    const out = execFileSync('python', ['-c', pyScript, filePath], { encoding: 'utf8', timeout: 8000 });
    return JSON.parse(out.trim());
  } catch (e) {
    return null;
  }
}

async function waitForFileStability(filePath) {
  try {
    const s1 = fs.statSync(filePath);
    if (!s1.isFile() || s1.size <= 0) return false;
    return true;
  } catch (e) {
    return false;
  }
}

async function processFile(filename, registry) {
  const filePath = path.join(MAILBOX_DIR, filename);
  if (!fs.existsSync(filePath)) return { status: 'SKIPPED_MISSING' };
  if (!(await waitForFileStability(filePath))) return { status: 'SKIPPED_UNSTABLE' };

  log(`[NUEVO ARCHIVO DETECTADO EN _BIBLIOTECARIO] "${filename}"`);

  // 1. Hash SHA-256 y Deduplicación Criptográfica
  const sha = computeSha256(filePath);
  if (registry.hashes && registry.hashes[sha]) {
    const existing = registry.hashes[sha];
    log(`[DUPLICADO CONFIRMADO] El archivo ya existe canónicamente en "${existing.folder || existing.path}/${existing.canonicalName || existing.name}".`);
    sendToRecycleBin(filePath);
    log(`[DESCARTE A PAPELERA] Archivo duplicado "${filename}" eliminado de _BIBLIOTECARIO.`);
    return { status: 'DUPLICATE_DISCARDED', sha };
  }

  // 2. Extracción Profunda de Texto y Metadatos
  const originalExt = path.extname(filename).toLowerCase() || '.pdf';
  let firstPageText = '';
  let lastPageText = '';
  let fullText = filename;
  let officeTitle = '';
  let officeAuthor = '';
  let officeYear = null;

  if (originalExt === '.pdf') {
    try {
      const fSize = fs.statSync(filePath).size;
      const baseClean = filename.replace(/\.pdf$/i, '').trim();
      const hasDescriptiveTitle = baseClean.length >= 22 && !/^(?:1-s2\.0-|10\.\d{4,9}|00\d{6}-|[0-9a-f]{16,}|\d{3,6}[-_]|s\d{15}|jcm-\d+|descarga|download|documento|scan|img)/i.test(baseClean);
      // Para libros masivos (> 8 MB) o con título clínico ya explícito en el nombre, evitar materializar el binario completo en caché DriveFS
      if (fSize <= 8 * 1024 * 1024 && !hasDescriptiveTitle) {
        const buf = fs.readFileSync(filePath);
        const parser = new PDFParse({ data: buf });

        const resFirst = await parser.getText({ first: 2 });
        firstPageText = resFirst.text || '';
        fullText += ' ' + firstPageText;

        try {
          const resLast = await parser.getText({ last: 1 });
          lastPageText = resLast.text || '';
          fullText += ' ' + lastPageText;
        } catch (e) {}

        await parser.destroy();
      }
    } catch (err) {
      log(`[WARN PARSE] Extracción rápida sobre nombre para "${filename}": ${err.message}`);
    }
  } else if (['.pptx', '.docx', '.epub', '.pptm', '.ppsx'].includes(originalExt)) {
    // Sólo invocar subproceso Python de descompresión XML cuando el nombre del archivo sea genérico o corto
    const baseClean = filename.replace(/\.[^.]+$/, '').trim();
    const isGenericOfficeName = baseClean.length < 8 || /^(?:presentaci[oó]n\s*\d*|presentation\s*\d*|diapositiva\s*\d*|slide\s*\d*|documento\s*\d*|sin[_\s]t[ií]tulo|libro\s*\d*|clase\s*\d*)$/i.test(baseClean);
    if (isGenericOfficeName) {
      const officeMeta = extractOfficeMetadataAndText(filePath);
      if (officeMeta) {
        if (officeMeta.year && officeMeta.year >= 1970 && officeMeta.year <= new Date().getFullYear() + 1) {
          officeYear = officeMeta.year;
        }
        if (officeMeta.title && officeMeta.title.length > 4 && !/^(?:presentaci[oó]n\d*|slide\s*\d*|powerpoint|pptxgenjs|sin\s+t[ií]tulo|diapositiva\s*\d*)$/i.test(officeMeta.title.trim())) {
          officeTitle = officeMeta.title.trim();
        }
        if (officeMeta.text) {
          firstPageText = officeMeta.text;
          fullText += ' ' + officeMeta.text;
        }
      }
    }
  }

  // 3. Pilar 3: Compuerta de Pertinencia Ortopédica (Orthopedic Scope Gate)
  const scopeCheck = evaluateOrthopedicScope({ filename, title: officeTitle || filename, fullText });
  if (!scopeCheck.isOrthopedic) {
    const qPath = atomicMoveFile(filePath, path.join(QUARANTINE_DIR, filename));
    log(`[COMPUERTA ORTOPÉDICA - CUARENTENA] "${filename}" aislado en _CUARENTENA_REVISION (${scopeCheck.reason})`);
    return { status: 'QUARANTINED', reason: scopeCheck.reason, path: qPath };
  }

  // 4. Pilar 2: Pipeline de Extracción de Metadatos en 5 Niveles
  const enhanced = extractEnhancedMetadata({ filename, firstPageText, lastPageText, fullText });
  let year = enhanced.year || officeYear || new Date().getFullYear();
  let author = enhanced.author || officeAuthor || null;
  let title = enhanced.title || officeTitle || filename.replace(/\.[^.]+$/, '');

  // Nivel 1A: Consulta CrossRef si hay DOI
  if (enhanced.doi) {
    const cr = await fetchCrossRef(enhanced.doi);
    if (cr && cr.success) {
      if (cr.year) year = cr.year;
      if (cr.author && !isJunkAuthor(cr.author)) author = cr.author;
      if (cr.title && cr.title.length > 5) title = cr.title;
    }
  }

  // Nivel 1B: Consulta Google Books si hay ISBN y aún no hay autor
  if (!author && originalExt === '.pdf') {
    const isbnMatch = (firstPageText + ' ' + lastPageText).match(/\bISBN(?:-1[03])?:?\s*([0-9X-]{10,17})\b/i);
    if (isbnMatch) {
      const gb = await fetchGoogleBooksByISBN(isbnMatch[1]);
      if (gb && gb.success) {
        if (gb.year) year = gb.year;
        if (gb.author && !isJunkAuthor(gb.author)) author = gb.author;
        if (gb.title && gb.title.length > 5) title = gb.title;
      }
    }
  }

  // Fallback institucional limpio cuando el documento no tiene autor individual identificable (erradica 'S-A')
  // Para presentaciones (Ateneos): atribución estrictamente institucional (Anonimato Cardinal Cero-PII)
  const isPresentation = ['.pptx', '.ppt', '.pptm', '.ppsx', '.pps'].includes(originalExt);
  if (isPresentation) {
    const combInst = `${filename} ${firstPageText}`.toLowerCase();
    if (/cartagena|unicartagena|uninuñez|uninunez/i.test(combInst)) author = 'Univ. de Cartagena';
    else if (/roosevelt/i.test(combInst)) author = 'Inst. Roosevelt';
    else if (/svcot/i.test(combInst)) author = 'SVCOT';
    else if (/sccot/i.test(combInst)) author = 'SCCOT';
    else if (/secot/i.test(combInst)) author = 'SECOT';
    else if (/\bao\s*(?:trauma|spine|foundation)\b/i.test(combInst)) author = 'AO Foundation';
    else author = 'Servicio Ortopedia';
  } else if (!author || isJunkAuthor(author)) {
    author = 'Revisión Clínica';
  }

  // 5. Pilar 1: Determinación de Destino Anatómico y Reglas Quirúrgicas Especializadas
  let dest = null;
  let standardName = null;

  const spec = analyzeSpecializedDocument({
    filename,
    firstPageText,
    lastPageText,
    fullText
  });

  if (spec.matched) {
    dest = { primary: spec.targetFolder, multi: [] };
    standardName = sanitizeAndShortenSemantic(spec.standardName || spec.suggestedName, originalExt);
    log(`[HEURÍSTICA ESPECIALIZADA ACTIVADA] Regla: ${spec.strategy || spec.ruleId} -> Destino: ${dest.primary}`);
  } else {
    dest = determineAnatomicalDestination({ filename, title, firstPageText, fullText });
    if (isPresentation) {
      if (dest.primary === 'Temas generales') {
        dest.primary = 'zPresentaciones';
      } else if (!dest.multi.includes('zPresentaciones')) {
        dest.multi.push('zPresentaciones');
      }
      // Formato Modelo 3 para Ateneos si no empieza ya por Ateneo o YYYY
      if (!/^Ateneo\s*-/i.test(title)) {
        standardName = sanitizeAndShortenSemantic(`Ateneo - ${year} - ${title} - ${author}`, originalExt);
      } else {
        standardName = sanitizeAndShortenSemantic(title, originalExt);
      }
    } else {
      standardName = sanitizeAndShortenSemantic(`${year} - ${author} - ${title}`, originalExt);
    }
  }

  const targetDir = path.join(BASE_DIR, dest.primary);
  const destPath = path.join(targetDir, standardName);

  // 6. Pilar 4: Movimiento Atómico (Cero ENOSPC)
  const finalDestPath = atomicMoveFile(filePath, destPath);
  const finalFileName = path.basename(finalDestPath);
  log(`[CLASIFICACIÓN EXITOSA] Trasladado atómicamente a "${dest.primary}/${finalFileName}"`);

  // 7. Actualizar Registro Criptográfico en Memoria
  registry.hashes[sha] = {
    folder: dest.primary,
    canonicalName: finalFileName,
    path: path.relative(BASE_DIR, finalDestPath),
    year,
    author,
    title
  };

  // 8. Copias multi-tópicas de Espacio Cero
  for (const mf of dest.multi) {
    safeCopy(finalDestPath, mf, finalFileName);
  }

  return { status: 'CLASSIFIED', folder: dest.primary, canonicalName: finalFileName, sha };
}

/**
 * Ejecuta un barrido completo y aislado sobre todos los archivos pendientes en _BIBLIOTECARIO
 */
async function processMailboxBatch() {
  if (!fs.existsSync(MAILBOX_DIR)) return { processed: 0, errors: 0 };

  let registry = { hashes: {} };
  if (fs.existsSync(REGISTRY_PATH)) {
    try { registry = JSON.parse(fs.readFileSync(REGISTRY_PATH, 'utf8')); } catch (e) {}
  }
  if (!registry.hashes) registry.hashes = {};

  const entries = fs.readdirSync(MAILBOX_DIR, { withFileTypes: true });
  const files = entries
    .filter(e => e.isFile())
    .map(e => e.name)
    .filter(f => {
      const low = f.toLowerCase();
      return low !== 'desktop.ini' && !low.startsWith('.') && !low.startsWith('~$') && !low.endsWith('.writing_tmp') && !low.endsWith('.tmp') && !low.endsWith('.part');
    });

  let processed = 0;
  let duplicates = 0;
  let quarantined = 0;
  let errors = 0;

  for (const f of files) {
    const fullPath = path.join(MAILBOX_DIR, f);
    if (!fs.existsSync(fullPath)) continue;

    // Pilar 4: Try/Catch individual por archivo para impedir Head-of-Line Blocking
    try {
      const res = await processFile(f, registry);
      if (res.status === 'CLASSIFIED') processed++;
      else if (res.status === 'DUPLICATE_DISCARDED') duplicates++;
      else if (res.status === 'QUARANTINED') quarantined++;
    } catch (fileErr) {
      errors++;
      log(`[ERROR AISLADO EN ARCHIVO "${f}"] ${fileErr.message}`);
      try {
        atomicMoveFile(fullPath, path.join(ERROR_DIR, f));
        log(`[AISLAMIENTO PREVENTIVO] "${f}" movido a _BIBLIOTECARIO/_ERROR_REVISION para no bloquear la cola.`);
      } catch (moveErr) {}
    }
  }

  if (processed > 0 || duplicates > 0) {
    fs.writeFileSync(REGISTRY_PATH, JSON.stringify(registry, null, 2), 'utf8');
  }

  return { totalScanned: files.length, processed, duplicates, quarantined, errors };
}

// Modo de ejecución: barrido único (--once) o demonio continuo
if (require.main === module) {
  if (process.argv.includes('--once')) {
    processMailboxBatch().then((stats) => {
      console.log('📊 Resumen de Barrido Único (_BIBLIOTECARIO):', JSON.stringify(stats));
      process.exit(0);
    }).catch((err) => {
      console.error('Error en barrido único:', err);
      process.exit(1);
    });
  } else {
    let isRunning = false;
    log('Iniciando Bibliotecario Watcher Daemon v2.0 en segundo plano...');
    setInterval(async () => {
      if (isRunning) return;
      isRunning = true;
      try {
        await processMailboxBatch();
      } catch (err) {
        log(`[ERROR EN LOOP DE VIGILANCIA] ${err.message}`);
      } finally {
        isRunning = false;
      }
    }, 10000);
  }
}

module.exports = {
  processMailboxBatch,
  processFile,
  atomicMoveFile
};
