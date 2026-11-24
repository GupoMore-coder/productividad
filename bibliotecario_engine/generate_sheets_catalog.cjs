/**
 * GENERADOR DE CATÁLOGO MAESTRO PARA GOOGLE SHEETS v2.0 (Pilar 5 Auditado)
 * Procesa enriched_drive_registry.json, infiere metadatos clínicos profundos:
 * (Año, Autor, Título, Categoría Anatómica, Tipo de Publicación Desacoplado, Clasificación AO con fronteras \b, Términos MeSH)
 */

const fs = require('fs');
const path = require('path');
const { isJunkAuthor } = require('./classifier_heuristics.cjs');

const REGISTRY_PATH = path.join(__dirname, 'knowledge', 'enriched_drive_registry.json');
const CSV_OUT = path.join(__dirname, 'knowledge', 'inventario_maestro.csv');
const JSON_OUT = path.join(__dirname, 'knowledge', 'master_catalog.json');

// Clasificaciones AO con fronteras de palabra estrictas (\b) para evitar colisiones léxicas (ej. Engi-neer o autor Smith)
const AO_KEYWORDS = [
  { match: /\b(?:femur\s+proximal|fémur\s+proximal|proximal\s+femur|trocant\w*|subtrocant\w*|cuello\s+femoral|femoral\s+neck|fractura\w*\s+de\s+cadera|hip\s+fractur\w*|pauwels|garden|ao\s*31|31-[a-c])\b/i, ao: 'AO 31 (Fémur Proximal)' },
  { match: /\b(?:diafisis\s+femoral|diáfisis\s+femoral|femoral\s+shaft|ao\s*32|32-[a-c])\b/i, ao: 'AO 32 (Fémur Diafisario)' },
  { match: /\b(?:femur\s+distal|fémur\s+distal|distal\s+femur|supracondil\w*\s+fem\w*|hoffa|ao\s*33|33-[a-c])\b/i, ao: 'AO 33 (Fémur Distal)' },
  { match: /\b(?:rotula|rótula|patella\w*|ao\s*34|34-[a-c])\b/i, ao: 'AO 34 (Rótula)' },
  { match: /\b(?:platillo\w*\s+tibial\w*|meseta\s+tibial|tibial\s+plateau|schatzker|ao\s*41|41-[a-c])\b/i, ao: 'AO 41 (Tibia Proximal)' },
  { match: /\b(?:diafisis\s+tibial|diáfisis\s+tibial|tibial\s+shaft|ao\s*42|42-[a-c])\b/i, ao: 'AO 42 (Tibia Diafisaria)' },
  { match: /\b(?:pilon\s+tibial|pilón\s+tibial|tibial\s+pilon|distal\s+tibia|tibia\s+distal|ao\s*43|43-[a-c])\b/i, ao: 'AO 43 (Tibia Distal / Pilón)' },
  { match: /\b(?:maleol\w*|malleol\w*|fractura\w*\s+de\s+tobillo|ankle\s+fractur\w*|weber\s+[abc]|laughe[-\s]hansen|ao\s*44|44-[a-c])\b/i, ao: 'AO 44 (Tobillo / Maleolar)' },
  { match: /\b(?:humero\s+proximal|húmero\s+proximal|proximal\s+humer\w*|neer\s+(?:classif\w*|fractur\w*|type|part)|clasificacion\s+de\s+neer|ao\s*11|11-[a-c])\b/i, ao: 'AO 11 (Húmero Proximal)' },
  { match: /\b(?:diafisis\s+humeral|diáfisis\s+humeral|humeral\s+shaft|holstein[-\s]lewis|ao\s*12|12-[a-c])\b/i, ao: 'AO 12 (Húmero Diafisario)' },
  { match: /\b(?:humero\s+distal|húmero\s+distal|distal\s+humer\w*|supracondylar\s+humer\w*|supracondilea\s+humeral|gartland|ao\s*13|13-[a-c])\b/i, ao: 'AO 13 (Húmero Distal)' },
  { match: /\b(?:radio\s+proximal|olecranon|olécranon|cupula\s+radial|cúpula\s+radial|radial\s+head|mason\s+type|monteggia|ao\s*21|21-[a-c])\b/i, ao: 'AO 21 (Radio/Cúbito Proximal)' },
  { match: /\b(?:radio\s+distal|distal\s+radius|colles|smith['’]?s?\s+fractur\w*|fractura\s+de\s+smith|barton|galeazzi|ao\s*23|23-[a-c])\b/i, ao: 'AO 23 (Radio Distal)' },
  { match: /\b(?:anillo\s+pelvico|pelvic\s+ring|fractura\w*\s+de\s+pelvis|pelvic\s+fractur\w*|acetabul\w*|judet|letournel|tile|young[-\s]burgess|ao\s*61|ao\s*62)\b/i, ao: 'AO 61 / 62 (Pelvis y Acetábulo)' },
  { match: /\b(?:columna\s+(?:cervical|toracica|lumbar|vertebral)|cervical\s+spine|thoracolumbar|toracolumbar|lumbar\s+spine|espondilolistesis|escoliosis|scoliosis|ao\s*spine|ao\s*5[0-3])\b/i, ao: 'AO Spine (Columna Vertebral)' }
];

// Mapeo MeSH clínico común con fronteras de palabra
const MESH_KEYWORDS = [
  { match: /\b(?:artroplast\w*|arthroplast\w*|prosthes\w*|replacement|protesis|prótesis)\b/i, mesh: 'Arthroplasty, Replacement; Joint Prosthesis' },
  { match: /\b(?:artroscop\w*|arthroscop\w*)\b/i, mesh: 'Arthroscopy; Minimally Invasive Surgical Procedures' },
  { match: /\b(?:osteosintesis|osteosynthesis|internal\s+fixation|plating|nailing|clavo\w*|placa\w*)\b/i, mesh: 'Fracture Fixation, Internal; Bone Plates; Bone Nails' },
  { match: /\b(?:fijacion\s+externa|fijador\s+externo|external\s+fixat\w*|ilizarov|hexapod\w*)\b/i, mesh: 'External Fixators; Fracture Fixation' },
  { match: /\b(?:infeccion\w*|infection\w*|osteomielitis|osteomyelitis|septic|biofilm|antibiotic\w*)\b/i, mesh: 'Osteomyelitis; Surgical Wound Infection; Anti-Bacterial Agents' },
  { match: /\b(?:pseudoartrosis|nonunion|non[-\s]union|malunion)\b/i, mesh: 'Fractures, Ununited; Bone Regeneration' },
  { match: /\b(?:osteotom\w*|tomofix)\b/i, mesh: 'Osteotomy; Bone Realignment' },
  { match: /\b(?:ligamento\s+cruzado|acl|pcl|cruciate)\b/i, mesh: 'Anterior Cruciate Ligament Injuries; Reconstruction' },
  { match: /\b(?:manguito\s+rotador|rotator\s+cuff)\b/i, mesh: 'Rotator Cuff Injuries; Tendon Repair' },
  { match: /\b(?:abordaje\w*|surgical\s+approach\w*|vias?\s+de\s+acceso)\b/i, mesh: 'Orthopedic Procedures; Surgical Exposure' }
];

function inferClinicalMetadata(filename, folderPath) {
  const ext = path.extname(filename || '').toLowerCase();
  const base = String(filename || '').replace(/\.(pdf|pptx|ppt|pptm|ppsx|pps|docx|doc|pub|epub|odt)$/i, '').trim();

  let year = '';
  let author = '';
  let title = base;
  let docType = 'Artículo Original';
  let aoClass = 'N/A';
  let meshTerms = 'Orthopedics; Traumatology';

  // 1. Extraer Año, Autor y Título (desacoplado de Tipo_Documento)
  if (/^Ateneo\s*-/i.test(base)) {
    const parts = base.split(/\s+-\s+/).map(p => p.trim());
    if (parts.length >= 3 && /^(?:19|20)\d{2}$/.test(parts[1])) {
      year = parts[1];
      title = parts[2];
      author = parts.length >= 4 && !isJunkAuthor(parts[3]) ? parts[3] : 'Servicio Ortopedia';
    } else if (parts.length >= 2) {
      title = parts.slice(1).join(' - ');
      author = 'Servicio Ortopedia';
    }
  } else {
    const match = base.match(/^((?:19|20)\d{2})\s+-\s+(.+?)\s+-\s+(.+)$/) || base.match(/^((?:19|20)\d{2})\s*-\s*([^-]+)\s*-\s*(.+)$/);
    if (match) {
      year = match[1];
      const candAuthor = match[2].trim();
      author = isJunkAuthor(candAuthor) ? 'Revisión Clínica' : candAuthor;
      title = match[3].trim();
    } else if (base.startsWith('Capitulo AO')) {
      author = 'AO Foundation / Südkamp';
    } else if (base.startsWith('Manual AO')) {
      author = 'AO Foundation';
    }
  }

  // Rescatar año si estaba vacío pero figura en el nombre
  if (!year) {
    const ym = base.match(/\b(19[6-9]\d|20[0-2]\d)\b/);
    year = ym ? ym[1] : '2024';
  }
  if (!author || isJunkAuthor(author)) {
    author = ['.pptx', '.ppt', '.pptm', '.ppsx'].includes(ext) ? 'Servicio Ortopedia' : 'Revisión Clínica';
  }

  // 2. Categoría Anatómica
  let category = 'Temas generales';
  if (folderPath) {
    const parts = folderPath.replace('H:\\Mi unidad\\Información Ortopedia\\', '').split(/[\\/]/);
    if (parts.length > 0 && parts[0]) {
      category = parts[0];
      if (category.toLowerCase() === 'zpresentaciones') {
        category = 'Ateneos y Conferencias';
      }
    }
  }

  // 3. Inferir Tipo_Documento de forma 100% independiente (Pilar 5)
  const norm = (filename + ' ' + (folderPath || '')).toLowerCase();
  const isPresExt = ['.pptx', '.ppt', '.pptm', '.ppsx', '.pps'].includes(ext);

  if (isPresExt || /^ateneo\s*-/i.test(base) || category === 'Ateneos y Conferencias') {
    docType = 'Presentación de Ateneo Clínico';
  } else if (category === 'Libros' || /\b(?:libro|tratado|textbook|atlas\s+de|campbell|rockwood|tachdjian)\b/i.test(norm)) {
    docType = 'Tratado / Libro de Referencia';
  } else if (category === 'EMC Ortopedia' || /\bemc\b/i.test(base)) {
    docType = 'Fascículo EMC (Elsevier)';
  } else if (category === 'Catálogos de Materiales ortopédicos' || /\b(?:tecnica\s+quirurgica|técnica\s+quirúrgica|technique\s+guide|surgical\s+technique|catalogo|catálogo)\b/i.test(norm)) {
    docType = 'Técnica Quirúrgica / Catálogo';
  } else if (base.startsWith('Capitulo AO')) {
    docType = 'Capítulo de Tratado AO';
  } else if (base.startsWith('Manual AO')) {
    docType = 'Manual Quirúrgico AO';
  } else if (/\b(?:guia\s+de\s+practica|clinical\s+practice\s+guideline|guideline\w*|protocolo|consenso)\b/i.test(norm)) {
    docType = 'Guía de Práctica Clínica';
  } else if (/\b(?:systematic\s+review|meta[-\s]analysis|revision\s+sistematica|revisión\s+sistemática|metaanalisis)\b/i.test(norm)) {
    docType = 'Revisión Sistemática / Meta-análisis';
  }

  // 4. Inferir clasificación AO con fronteras de palabra (\b)
  for (const aoItem of AO_KEYWORDS) {
    if (aoItem.match.test(norm)) {
      aoClass = aoItem.ao;
      break;
    }
  }

  // 5. Inferir términos MeSH
  const foundMesh = [];
  for (const m of MESH_KEYWORDS) {
    if (m.match.test(norm)) {
      foundMesh.push(m.mesh);
    }
  }
  if (foundMesh.length > 0) {
    meshTerms = foundMesh.join(' | ');
  }

  return { year, author, title, docType, aoClass, meshTerms, category };
}

module.exports = {
  inferClinicalMetadata,
  AO_KEYWORDS,
  MESH_KEYWORDS
};
