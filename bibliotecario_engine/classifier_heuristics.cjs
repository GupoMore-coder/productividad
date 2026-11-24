/**
 * CLASSIFIER HEURISTICS ENGINE v2.0 (Motor Heurístico y Semántico de Clasificación Quirúrgica)
 * Integra los 7 Pilares de Auditoría:
 * 1. Pilar 1: Motor de Clasificación Anatómica por Scoring Ponderado Multicapa y Fronteras Léxicas (\b).
 * 2. Pilar 2: Pipeline de Extracción de Metadatos en 5 Niveles (DOI/SciHub/PII, Nombre Original, Colofón, Cabecera, Filtro Anti-Basura Office).
 * 3. Pilar 3: Compuerta de Pertinencia Ortopédica (Orthopedic Scope Gate) y detección de duplicados traducidos (.en.es).
 * 4. Pilar 4 & 5: Truncado semántico en límite de palabra y tipología documental desacoplada.
 * 5. Pilar 6: Ciclo de Autoaprendizaje Persistente 100% Idempotente (learned_rules.json).
 */

const fs = require('fs');
const path = require('path');

const KNOWLEDGE_DIR = path.join(__dirname, 'knowledge');
const SURGICAL_RULES_PATH = path.join(KNOWLEDGE_DIR, 'surgical_heuristics.json');
const LEARNED_RULES_PATH = path.join(KNOWLEDGE_DIR, 'learned_rules.json');

// Lista negra de autores basura generados por metadatos de Windows / Office / Software
const JUNK_AUTHORS_REGEX = /^(?:s-a|s\/a|n\/a|na|none|null|undefined|unknown|desconocido|autor|author|user|usuario|admin|administrador|windows user|microsoft office user|office user|hp|dell|lenovo|asus|acer|toshiba|macbook|pc|laptop|m\s+aa|maa|pptxgenjs(?:\s+presentation)?|powerpoint|presentacion\d*|presentation\d*|axial|coronal|sagital|descarga|download|scihub|sci-hub|elsevier|springer|wolters kluwer|lww|medscape|uptodate|secot|ao)$/i;

// Modismos y colisiones léxicas que contienen subcadenas anatómicas engañosas ("hand", "mano", "plate", "spine")
const IDIOMATIC_FALSE_POSITIVES = [
  /\bon\s+the\s+other\s+hand\b/gi,
  /\bon\s+one\s+hand\b/gi,
  /\bat\s+hand\b/gi,
  /\bin\s+hand\b/gi,
  /\bfirst[-\s]?hand\b/gi,
  /\bsecond[-\s]?hand\b/gi,
  /\bby\s+hand\b/gi,
  /\bhand\s+in\s+hand\b/gi,
  /\b(?:left|right)[-\s]?hand\s+(?:side|column|corner|panel|page)\b/gi,
  /\bhand[-\s]?held\b/gi,
  /\bhandling\b/gi,
  /\bhandled\b/gi,
  /\bhandler\b/gi,
  /\bhandbook\b/gi,
  /\bhandout\b/gi,
  /\bde\s+primera\s+mano\b/gi,
  /\bde\s+segunda\s+mano\b/gi,
  /\ba\s+mano\b/gi,
  /\bbajo\s+mano\b/gi,
  /\bechar\s+mano\b/gi,
  /\bmano\s+de\s+obra\b/gi,
  /\btemplate[s]?\b/gi,
  /\bboilerplate\b/gi,
  /\bcontemplate[ds]?\b/gi,
  /\bscapular\s+spine\b/gi,
  /\biliac\s+spine\b/gi,
  /\btibial\s+spine[s]?\b/gi,
  /\bspine\s+of\s+(?:the\s+)?(?:scapula|ischium|tibia|sphenoid)\b/gi,
  /\bespina\s+(?:iliaca|escapular|tibial|ciatica)\b/gi,
  /\bengineer(?:ing|s|ed)?\b/gi,
  /\bpioneer(?:ing|s|ed)?\b/gi,
  /\bveneer[s]?\b/gi
];

// Matriz de Reglas Anatómicas Ponderadas con Fronteras de Palabra (\b)
const ANATOMICAL_SCORING_RULES = [
  {
    category: 'Mano',
    highSpecificity: /\b(?:carpal\s+tunnel|tunel\s+carpiano|scaphoid|escafoides|metacarp\w*|phalang\w*|falange\w*|dupuytren|de\s+quervain|trigger\s+finger|dedo\s+en\s+gatillo|flexor\s+tendon\w*|extensor\s+tendon\w*|distal\s+radius|radio\s+distal|colles|volar\s+locking\s+plate|tfcc|fibrocartilago\s+triangular|kierner|kienbock|rhizarthrosis|rizartrosis|boutonniere|mallet\s+finger|stener|bennett|rolando|guyon)\b/gi,
    generalTerms: /\b(?:hand\s+surgery|cirugia\s+de\s+(?:la\s+)?mano|wrist|muneca|muñeca|carpo|carpal|thumb|pulgar|hand\s+fractur\w*|hand\s+injur\w*|fractura\w*\s+de\s+mano)\b/gi,
    aoCodes: /\b(?:ao\s*23|23-[a-c]\d?|ao\s*7[0-9])\b/gi
  },
  {
    category: 'Cadera y Pelvis',
    highSpecificity: /\b(?:femoral\s+neck|cuello\s+femoral|intertrochanter\w*|pertrochanter\w*|pertrocanter\w*|subtrochanter\w*|subtrocanter\w*|trochanter\w*|trocanter\w*|acetabul\w*|pelvic\s+ring|anillo\s+pelvico|pelvic\s+fractur\w*|fractura\w*\s+de\s+pelvis|total\s+hip|artroplastia\s+(?:total\s+)?de\s+cadera|hemiartroplastia\s+de\s+cadera|hip\s+arthroplast\w*|hip\s+fractur\w*|fractura\w*\s+de\s+cadera|pauwels|garden|pipkin|judet|letournel|stoppa|kochler|langenbeck|periacetabular|ganz|femoroacetabular|cam\s+impingement|pincer|legg[-\s]calve[-\s]perthes|slipped\s+capital|epifisiolisis\s+femoral|dhs|pfna?|cefalomedular)\b/gi,
    generalTerms: /\b(?:hip|cadera|pelvis|pelvic|proximal\s+femur|femur\s+proximal|fémur\s+proximal|sacroiliac\w*|sacroiliaca|ilioinguinal|iliopsoas)\b/gi,
    aoCodes: /\b(?:ao\s*31|31-[a-c]\d?|ao\s*61|ao\s*62|61-[a-c]\d?|62-[a-c]\d?)\b/gi
  },
  {
    category: 'Columna',
    highSpecificity: /\b(?:cervical\s+spine|lumbar\s+spine|thoracic\s+spine|thoracolumbar|toracolumbar|lumbosacr\w*|columna\s+(?:cervical|toracica|lumbar|vertebral)|scoliosis|escoliosis|kyphosis|cifosis|spondylolisthesis|espondilolistesis|spondylodiscitis|espondilodiscitis|discectom\w*|laminectom\w*|pedicle\s+screw\w*|tornillo\w*\s+pedicular\w*|transpedicular|interbody\s+fusion|alif|plif|tlif|xlif|acdf|odontoid\w*|odontoidea|jefferson|hangman|burst\s+fractur\w*|denis|lenke|tlics|magerl|synmesh|spinal\s+cord\s+injur\w*|myelopath\w*|mielopatia|radiculopath\w*|hernia\s+discal)\b/gi,
    generalTerms: /\b(?:spine\s+surgery|spinal|vertebral|vertebra\w*|raquis|lumbar|cervical|sacral|sacro|coccyx|coccix|intervertebral\s+disc)\b/gi,
    aoCodes: /\b(?:ao\s*spine|ao\s*5[0-3])\b/gi
  },
  {
    category: 'Hombro',
    highSpecificity: /\b(?:rotator\s+cuff|manguito\s+rotador|reverse\s+(?:total\s+)?shoulder|artroplastia\s+(?:reversa|inversa)\s+de\s+hombro|glenohumeral|inestabilidad\w*\s+gh|luxacion\w*\s+gh|glenoid\w*|glenoidea|bankart|hill[-\s]sachs|latarjet|slap\s+lesion|acromioclavicular|acromioplast\w*|clavicul\w*|clavicle|supraspinatus|supraespinoso|infraspinatus|infraespinoso|subscapularis|subescapular|proximal\s+humer\w*|humero\s+proximal|húmero\s+proximal|floating\s+shoulder|hombro\s+flotante)\b/gi,
    generalTerms: /\b(?:shoulder|hombro|scapula\w*|escapula\w*|acromion|coracoid\w*|coracoides|deltopectoral)\b/gi,
    aoCodes: /\b(?:ao\s*11|11-[a-c]\d?|ao\s*15)\b/gi
  },
  {
    category: 'Codo',
    highSpecificity: /\b(?:olecranon|radial\s+head|cupula\s+radial|cúpula\s+radial|cabeza\s+radial|coronoid\w*|coronoides|terrible\s+triad|triada\s+terrible|monteggia|essex[-\s]lopresti|distal\s+humer\w*|humero\s+distal|húmero\s+distal|supracondylar|supracondilea|capitellum|capitelio|trochlea\w*|epicondyl\w*|epicondilitis|tennis\s+elbow|codo\s+de\s+tenista|cubital\s+tunnel|tunel\s+cubital|ulnar\s+collateral|biceps\s+distal|distal\s+biceps)\b/gi,
    generalTerms: /\b(?:elbow|codo|radioulnar\s+proximal|antebrazo\s+proximal)\b/gi,
    aoCodes: /\b(?:ao\s*13|13-[a-c]\d?|ao\s*21|21-[a-c]\d?)\b/gi
  },
  {
    category: 'Rodilla y Tibia',
    highSpecificity: /\b(?:tibial\s+plateau|platillo\w*\s+tibial\w*|meseta\s+tibial|schatzker|anterior\s+cruciate|posterior\s+cruciate|ligamento\s+cruzado|lca|lcp|acl\s+reconstruct\w*|pcl\s+reconstruct\w*|menisc\w*|patell\w*|rotula\w*|rótula|total\s+knee|unicompartmental\s+knee|artroplastia\s+(?:total\s+|unicompartimental\s+)?de\s+rodilla|knee\s+arthroplast\w*|high\s+tibial\s+osteotom\w*|osteotomia\s+tibial|tibial\s+shaft|diafisis\s+tibial|diáfisis\s+tibial|proximal\s+tibia\w*|tibia\s+proximal|posterolateral\s+corner|esquina\s+posterolateral|floating\s+knee|rodilla\s+flotante|hoffa|osteoarthrit\w*\s+of\s+the\s+knee|gonartrosis)\b/gi,
    generalTerms: /\b(?:knee|rodilla|tibia|tibial|poplite\w*|femorotibial|patellofemoral|femoropatelar)\b/gi,
    aoCodes: /\b(?:ao\s*34|ao\s*41|ao\s*42|41-[a-c]\d?|42-[a-c]\d?)\b/gi
  },
  {
    category: 'Pie y Tobillo',
    highSpecificity: /\b(?:calcane\w*|talus|talar|astragal\w*|pilon\s+fractur\w*|tibial\s+pilon|pilon\s+tibial|pilón\s+tibial|malleol\w*|maleol\w*|syndesmosis|sindesmosis|lisfranc|chopart|hallux\s+valgus|hallux\s+rigidus|metatars\w*|achilles|aquiles|charcot\s+(?:foot|neuroarthropath\w*|hindfoot)|pie\s+de\s+charcot|hindfoot|midfoot|forefoot|retropie|mediopie|antepie|ankle\s+arthrodes\w*|ankle\s+arthroplast\w*|ankle\s+fractur\w*|fractura\w*\s+de\s+tobillo|weber\s+[abc]|laughe[-\s]hansen|hawkins|sanders\s+classif\w*|syme\s+amputat\w*|plantar\s+fasciit\w*|fascitis\s+plantar|cavovarus|pes\s+planus|pie\s+plano)\b/gi,
    generalTerms: /\b(?:ankle|tobillo|foot\s+and\s+ankle|pie\s+y\s+tobillo|subtalar|subastragalina|tibiotalar|peroneal\s+tendon\w*|distal\s+tibia|tibia\s+distal)\b/gi,
    aoCodes: /\b(?:ao\s*43|ao\s*44|43-[a-c]\d?|44-[a-c]\d?|ao\s*8[0-9])\b/gi
  },
  {
    category: 'Femur',
    highSpecificity: /\b(?:femoral\s+shaft|diafisis\s+femoral|diáfisis\s+femoral|diafisiaria\w*\s+de\s+femur|distal\s+femur|femur\s+distal|fémur\s+distal|supracondylar\s+femur|intercondylar\s+femur|retrograde\s+(?:femoral\s+)?nail\w*|antegrade\s+femoral\s+nail\w*|clavo\s+femoral|periprosthetic\s+(?:distal\s+)?femur|fractura\w*\s+diafisaria\w*\s+de\s+femur)\b/gi,
    generalTerms: /\b(?:femur|fémur|femoral)\b/gi,
    aoCodes: /\b(?:ao\s*32|ao\s*33|32-[a-c]\d?|33-[a-c]\d?)\b/gi
  },
  {
    category: 'Humero',
    highSpecificity: /\b(?:humeral\s+shaft|diafisis\s+humeral|diáfisis\s+humeral|diafisiaria\w*\s+de\s+humero|holstein[-\s]lewis|radial\s+nerve\s+palsy\s+.*humer\w*|fractura\w*\s+diafisaria\w*\s+de\s+humero)\b/gi,
    generalTerms: /\b(?:humerus|humero|húmero|humeral)\b/gi,
    aoCodes: /\b(?:ao\s*12|12-[a-c]\d?)\b/gi
  },
  {
    category: 'Ortopedia Pediatrica',
    highSpecificity: /\b(?:pediatric\s+orthop\w*|paediatric\s+orthop\w*|ortopedia\s+pediatrica|ortopedia\s+infantil|arthrogryposis|artrogriposis|amyoplasia|clubfoot|pie\s+equinovaro|ponseti|congenital\s+vertical\s+talus|astragalo\s+vertical\s+congenito|talo\s+vertical|developmental\s+dysplasia\s+of\s+the\s+hip|displasia\s+(?:del\s+desarrollo\s+)?de\s+(?:la\s+)?cadera|osteogenesis\s+imperfecta|cerebral\s+palsy|paralisis\s+cerebral|mielomeningocele|myelomeningocele|gartland|salter[-\s]harris|physeal\s+fractur\w*|epifisiolisis|proximal\s+femoral\s+focal\s+deficiency|blount)\b/gi,
    generalTerms: /\b(?:pediatric\w*|paediatric\w*|pediatria|pediátrica|children|childhood|infantil|niños|neonato\w*|adolescent\s+idiopathic)\b/gi,
    aoCodes: /\b(?:ao\s*pediatric|pccf)\b/gi
  },
  {
    category: 'Infeccioso',
    highSpecificity: /\b(?:fracture[-\s]related\s+infection|osteomyelitis|osteomielitis|periprosthetic\s+joint\s+infection|septic\s+arthrit\w*|artritis\s+septica|biofilm|pin\s+tract\s+infection|infeccion\s+de\s+pines|masquelet\s+.*infect\w*|antibiotic[-\s]loaded\s+cement|espaciador\s+con\s+antibiotico|debridement\s+and\s+implant\s+retention|dair|crystallo\w*\s+.*infect\w*)\b/gi,
    generalTerms: /\b(?:infection\w*|infeccion\w*|infeccioso|antimicrobial|antibiotic\s+prophylaxis|profilaxis\s+antibiotica|necrotizing\s+fasciitis)\b/gi,
    aoCodes: null
  },
  {
    category: 'Ortopedia Oncologica',
    highSpecificity: /\b(?:osteosarcoma|chondrosarcoma|condrosarcoma|ewing\w*\s+sarcoma|sarcoma\s+de\s+ewing|giant\s+cell\s+tumor|tumor\s+de\s+celulas\s+gigantes|aneurysmal\s+bone\s+cyst|quiste\s+oseo\s+aneurismatico|enchondroma|encondroma|osteoid\s+osteoma|osteoma\s+osteoide|bone\s+metastas\w*|metastasis\s+osea\w*|pathologic\w*\s+fractur\w*|fractura\w*\s+patologica\w*|malignant\s+bone\s+tumor\w*|tumores?\s+malignos?\s+del\s+hueso|megaprosthes\w*|megaprotesis|modular\s+tumor\s+prosthes\w*|enneking)\b/gi,
    generalTerms: /\b(?:bone\s+tumor\w*|tumor\w*\s+oseo\w*|oncologia\s+ortopedica|orthopaedic\s+oncology|musculoskeletal\s+tumor\w*|soft\s+tissue\s+sarcoma|sarcoma)\b/gi,
    aoCodes: null
  },
  {
    category: 'Metabolismo Óseo',
    highSpecificity: /\b(?:osteoporos\w*|osteoporotic\s+fractur\w*|fragility\s+fractur\w*|fractura\w*\s+por\s+fragilidad|bisphosphonat\w*|bisfosfonat\w*|denosumab|teriparatid\w*|romosozumab|bone\s+mineral\s+density|densitometria\s+osea|heterotopic\s+ossification|osificacion\s+heterotopica|rickets|raquitismo|osteomalacia|paget\w*\s+disease\s+of\s+bone|metabolismo\s+oseo|bone\s+turnover|vitamin\s+d\s+deficiency)\b/gi,
    generalTerms: /\b(?:metabolic\s+bone|osteopenia|calcium\s+homeostasis|remodelado\s+oseo)\b/gi,
    aoCodes: null
  },
  {
    category: 'Reconstructiva',
    highSpecificity: /\b(?:ilizarov|distraction\s+osteogenesis|osteogenesis\s+por\s+distraccion|hexapod\w*|taylor\s+spatial\s+frame|masquelet|bone\s+transport|transporte\s+oseo|limb\s+lengthening|alargamiento\s+oseo|limb\s+salvage|salvamento\s+de\s+extremidad|orthoplastic|ortoplastica|free\s+flap\w*|colgajo\w*|nonunion|non[-\s]union|pseudoartrosis|malunion|consolidacion\s+viciosa|deformity\s+correction|correccion\s+de\s+deformidad\w*|external\s+fixat\w*|fijacion\s+externa|fijador\s+externo)\b/gi,
    generalTerms: /\b(?:reconstructiv\w*|bone\s+defect\w*|defecto\w*\s+oseo\w*|amputation\w*|amputacion\w*|desarticulacion)\b/gi,
    aoCodes: null
  },
  {
    category: 'Abordajes',
    highSpecificity: /\b(?:surgical\s+approach\w*|abordaje\w*\s+quirurgico\w*|vias?\s+de\s+acceso\s+quirurgico|anatomical\s+exposure\w*|hoppenfeld|anatomia\s+quirurgica)\b/gi,
    generalTerms: /\b(?:surgical\s+exposure|incision\s+and\s+exposure)\b/gi,
    aoCodes: null
  },
  {
    category: 'Ortopedia Deportiva y artroscopia',
    highSpecificity: /\b(?:arthroscop\w*|artroscop\w*|sports\s+medicine|medicina\s+deportiva|traumatologia\s+del\s+deporte|return\s+to\s+play|return\s+to\s+sport|osteochondral\s+autograft|mosaicplast\w*|microfractur\w*|autologous\s+chondrocyte|autologous\s+matrix[-\s]induced\s+chondrogenesis|hamstring\s+graft)\b/gi,
    generalTerms: /\b(?:athlete\w*|deportista\w*|sport\s+injur\w*|lesion\w*\s+deportiva\w*)\b/gi,
    aoCodes: null
  },
  {
    category: 'Materiales Osteosintesis',
    highSpecificity: /\b(?:locking\s+compression\s+plate|dynamic\s+compression\s+plate|biomechanical\s+comparison\s+of\s+(?:plates|screws|nails)|cerclage\s+wiring|poller\s+screw\w*|blocking\s+screw\w*|orthobiologics|ortobiologicos|bone\s+graft\s+substitute\w*|implant\s+removal|retiro\s+de\s+material\s+de\s+osteosintesis)\b/gi,
    generalTerms: /\b(?:osteosintesis|osteosynthesis|internal\s+fixation|biomecanica\s+de\s+implantes)\b/gi,
    aoCodes: null
  }
];

function loadRules() {
  let surgical = { rules: {} };
  let learned = { learned_resolutions: [] };

  if (fs.existsSync(SURGICAL_RULES_PATH)) {
    try { surgical = JSON.parse(fs.readFileSync(SURGICAL_RULES_PATH, 'utf8')); } catch (e) {}
  }
  if (fs.existsSync(LEARNED_RULES_PATH)) {
    try { learned = JSON.parse(fs.readFileSync(LEARNED_RULES_PATH, 'utf8')); } catch (e) {}
  }

  return { surgical: surgical.rules || {}, learned: learned.learned_resolutions || [] };
}

function stripAccents(str) {
  return String(str || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '');
}

/**
 * Limpia modismos falsos positivos antes de evaluar reglas anatómicas
 */
function stripIdiomaticFalsePositives(text) {
  let cleaned = String(text || '');
  for (const regex of IDIOMATIC_FALSE_POSITIVES) {
    cleaned = cleaned.replace(regex, ' ');
  }
  return cleaned;
}

/**
 * Valida si un autor extraído es basura de sistema/software
 */
function isJunkAuthor(authorStr) {
  if (!authorStr) return true;
  const clean = String(authorStr).trim();
  if (clean.length < 2 || clean.length > 85) return true;
  if (JUNK_AUTHORS_REGEX.test(clean)) return true;
  if (/^\d+$/.test(clean)) return true;
  if (/^(?:dr|dra|md|phd|residente|r[1-4])$/i.test(clean)) return true;
  return false;
}

/**
 * Truncado semántico en límite de palabra (nunca corta una palabra a la mitad)
 */
function sanitizeAndShortenSemantic(name, defaultExt = '.pdf', maxLen = 135) {
  const extMatch = String(name || '').match(/\.(pdf|pptx|ppt|pptm|ppsx|pps|docx|doc|pub|epub|odt)$/i);
  const ext = extMatch ? extMatch[0].toLowerCase() : (defaultExt.startsWith('.') ? defaultExt.toLowerCase() : '.' + defaultExt.toLowerCase());
  let clean = String(name || '')
    .replace(/[\u2010\u2011\u2012\u2013\u2014\u2015]/g, '-')
    .replace(/[<>:"/\\|?*\x00-\x1F]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .replace(/\.+$/, '');
  clean = clean.replace(/\.(pdf|pptx|ppt|pptm|ppsx|pps|docx|doc|pub|epub|odt)$/i, '').trim();

  if (clean.length > maxLen) {
    let sub = clean.substring(0, maxLen);
    const lastSpace = sub.lastIndexOf(' ');
    if (lastSpace > maxLen * 0.65) {
      sub = sub.substring(0, lastSpace);
    }
    clean = sub.replace(/[-,;:\s]+$/, '').trim();
  }
  return clean + ext;
}

/**
 * Pilar 3: Compuerta de Pertinencia Ortopédica (Orthopedic Scope Gate)
 */
function evaluateOrthopedicScope({ filename, title, fullText }) {
  const fn = String(filename || '').trim();
  const combined = stripAccents(`${fn} ${title || ''} ${fullText || ''}`).toLowerCase();

  // 1. Bloquear archivos ejecutables o de sistema
  if (/\.(exe|bat|cmd|msi|dll|sh|ps1|vbs|scr)$/i.test(fn)) {
    return { isOrthopedic: false, reason: 'EXECUTABLE_BINARY_BLOCKED' };
  }

  // 2. Detectar duplicados de traducción automática (.en.es)
  if (/\.en\.es(?:\.pdf)?$/i.test(fn) || /\.en\.es\b/i.test(title || '')) {
    return { isOrthopedic: false, reason: 'MACHINE_TRANSLATED_DUPLICATE_EN_ES' };
  }

  // 3. Detectar literatura de Ingeniería de Software / IA / Programación pura sin relación médica
  const isSoftwareDoc = /\b(?:agentic\s+engineer|spec[-\s]driven\s+development|react\.js|node\.js|kubernetes|docker\s+swarm|devops|full[-\s]stack\s+developer|javascript\s+framework)\b/i.test(combined);
  const hasMedicalTerms = /\b(?:orthop\w*|ortoped\w*|traumatolog\w*|fractur\w*|bone|hueso|joint|articulacion|surgery|cirugia|quirurgic\w*|patient\w*|paciente\w*|clinical|clinic\w*|femur|tibia|humer\w*|spine|columna|hip|cadera|knee|rodilla|shoulder|hombro|ankle|tobillo|hand|mano|tendon|ligament\w*|osteosintesis|arthroplast\w*|artroplastia)\b/i.test(combined);

  if (isSoftwareDoc && !/\b(?:fractur\w*|orthop\w*|ortoped\w*|patient\w*|cirugia)\b/i.test(combined)) {
    return { isOrthopedic: false, reason: 'NON_MEDICAL_SOFTWARE_LITERATURE' };
  }

  // 4. Detectar documentos administrativos hospitalarios puros (acuerdos de confidencialidad, reglamentos administrativos)
  if (/\b(?:acuerdo\s+de\s+confidencialidad\s+y\s+buen\s+uso|formato\s+de\s+vacaciones|cuenta\s+de\s+cobro|certificado\s+laboral)\b/i.test(combined)) {
    return { isOrthopedic: false, reason: 'ADMINISTRATIVE_NON_CLINICAL_DOCUMENT' };
  }

  return { isOrthopedic: true, hasMedicalTerms };
}

/**
 * Busca si un documento ya fue resuelto previamente por autoaprendizaje
 */
function findLearnedMatch(text, learnedRules) {
  const norm = stripAccents(text).toLowerCase();
  for (const item of learnedRules) {
    const sigWords = stripAccents(item.signature).toLowerCase().split(/\s+/).filter(Boolean);
    if (sigWords.length > 0 && sigWords.every(w => norm.includes(w))) {
      return item;
    }
  }
  return null;
}

/**
 * Algoritmo de extracción de año en última página / pie de imprenta / fine print / cabecera
 */
function extractYearFromColophon(lastPageText, firstPageText) {
  const maxYear = new Date().getFullYear() + 1;
  const textToScan = (lastPageText || '') + '\n' + (firstPageText || '');

  // 1. Patrones de copyright o publicación explícita: © 2008 Synthes, Copyright 2019, Published online 2021
  const copyMatches = textToScan.match(/(?:©|\(c\)|copyright|published(?:\s+online)?|received|accepted|printed\s+in|impreso\s+en|publicado\s+en)[^0-9\n]{0,35}\b(19[6-9]\d|20[0-2]\d)\b/gi);
  if (copyMatches && copyMatches.length > 0) {
    for (const m of copyMatches) {
      const ym = m.match(/\b(19[6-9]\d|20[0-2]\d)\b/);
      if (ym) {
        const y = parseInt(ym[1], 10);
        if (y >= 1960 && y <= maxYear) return y;
      }
    }
  }

  // 2. Patrones de citación de revista en cabecera/pie: e.g. "2021; 35(4):112-118" o "J Bone Joint Surg Am. 2018;"
  const citMatches = (firstPageText || '').match(/\b(19[7-9]\d|20[0-2]\d)\s*[;:]\s*\d+/);
  if (citMatches && citMatches[1]) {
    const y = parseInt(citMatches[1], 10);
    if (y >= 1970 && y <= maxYear) return y;
  }

  // 3. Patrones de códigos de catálogo al pie de última página
  const tailMatches = (lastPageText || '').match(/\b(19[89]\d|20[0-2]\d)\b/g);
  if (tailMatches && tailMatches.length > 0) {
    for (let i = tailMatches.length - 1; i >= 0; i--) {
      const y = parseInt(tailMatches[i], 10);
      if (y >= 1980 && y <= maxYear) return y;
    }
  }

  return null;
}

/**
 * Pilar 2: Extractor Inteligente de Metadatos desde Nombre de Archivo y Texto (Niveles 1-3)
 */
function extractEnhancedMetadata({ filename, firstPageText, lastPageText, fullText }) {
  const maxYear = new Date().getFullYear() + 1;
  const base = String(filename || '').replace(/\.(pdf|pptx|ppt|pptm|ppsx|pps|docx|doc|pub|epub|odt)$/i, '').trim();

  let year = null;
  let author = null;
  let title = base;
  let doi = null;
  let pii = null;

  // A. Detectar DOI en texto o en nombre de archivo tipo Sci-Hub (10.1016@j.cps.2019.02.011)
  const sciHubFileDoi = base.match(/\b(10\.\d{4,9})@([-._;()/:A-Za-z0-9]+)/);
  const stdFileDoi = base.match(/\b(10\.\d{4,9})[-/]([-._;()/:A-Za-z0-9]+)/);
  const textDoi = (fullText || firstPageText || '').match(/\b(10\.\d{4,9}\/[-._;()/:A-Za-z0-9]+)/);

  if (sciHubFileDoi) {
    doi = `${sciHubFileDoi[1]}/${sciHubFileDoi[2].replace(/\.en\.es$/i, '')}`;
  } else if (textDoi) {
    doi = textDoi[1].replace(/[;.,)]+$/, '');
  } else if (stdFileDoi && /\.[a-z0-9]/i.test(stdFileDoi[2])) {
    doi = `${stdFileDoi[1]}/${stdFileDoi[2].replace(/\.en\.es$/i, '')}`;
  }

  // Detectar PII de ScienceDirect (1-s2.0-S0020138322007197)
  const piiMatch = base.match(/1-s2\.0-(S[0-9X]{16,17})/i);
  if (piiMatch) {
    pii = piiMatch[1];
    // En PIIs de Elsevier modernos, los dígitos en posición 9-10 suelen ser el año (ej. S00201383 22 007197 -> 2022)
    const piiYearDigits = pii.substring(9, 11);
    if (/^\d{2}$/.test(piiYearDigits)) {
      const py = parseInt(piiYearDigits, 10);
      const fullPy = py <= 30 ? 2000 + py : 1900 + py;
      if (fullPy >= 1970 && fullPy <= maxYear) year = fullPy;
    }
  }

  // B. Parsear estructura ya existente en el nombre del archivo
  // Caso 1: "YYYY - Autor - Título" (usa ' - ' con espacios para preservar apellidos compuestos con guion como Kuan-Ting)
  const mStandard = base.match(/^((?:19|20)\d{2})\s+-\s+(.+?)\s+-\s+(.+)$/) || base.match(/^((?:19|20)\d{2})\s*-\s*([^-]+)\s*-\s*(.+)$/);
  if (mStandard) {
    const y = parseInt(mStandard[1], 10);
    if (y >= 1950 && y <= maxYear) year = y;
    const candidateAuthor = mStandard[2].trim();
    if (!isJunkAuthor(candidateAuthor)) author = candidateAuthor;
    title = mStandard[3].trim();
    // Si el propio título aún contiene un año real incrustado y el año de cabecera era el default 2026, rescatar el año real del título
    if (year === new Date().getFullYear()) {
      const embeddedYear = title.match(/\b(19[6-9]\d|20(?:0\d|1\d|2[0-5]))\b/);
      if (embeddedYear) year = parseInt(embeddedYear[1], 10);
    }
  } else {
    // Caso 2: "PrefijoInstitucional - YYYY Título" (ej. "Roosevelt - 2021 Amyoplasia and distal arthrogryposis")
    const mInstYear = base.match(/^(?:Roosevelt|Inst\.?\s*Roosevelt)\s*-\s*(?:((?:19|20)\d{2})\s+)?(.+)$/i);
    if (mInstYear) {
      author = 'Inst. Roosevelt';
      if (mInstYear[1]) year = parseInt(mInstYear[1], 10);
      title = mInstYear[2].replace(/^\d+\.\s*/, '').trim();
    } else {
      // Caso 3: "YYYY Título" al inicio (ej. "2019 Form and Force Closure of the Sacroiliac Joints")
      const mLeadingYear = base.match(/^((?:19[6-9]\d|20[0-2]\d))[\s_-]+([A-Za-zÁÉÍÓÚáéíóúÑñ].{8,})$/);
      if (mLeadingYear) {
        year = parseInt(mLeadingYear[1], 10);
        title = mLeadingYear[2].trim();
      }
      // Caso 4: "apellidoYYYY" corto (ej. "hecht2014", "lenoir2019", "nesbitt2004", "vint2021")
      const mAuthorYearShort = base.match(/^([a-zA-Z]{3,18})[-_]?((?:19[7-9]\d|20[0-2]\d))(?:\.en\.es)?$/);
      if (mAuthorYearShort && !/^(?:article|texto|slide|presentacion|estudio|revista|manual|libro)$/i.test(mAuthorYearShort[1])) {
        const rawAuth = mAuthorYearShort[1];
        author = rawAuth.charAt(0).toUpperCase() + rawAuth.slice(1).toLowerCase();
        year = parseInt(mAuthorYearShort[2], 10);
      }
      // Caso 5: "Autor-TituloRevistaYYYY" (ej. "Rao-TheMeniscusDeficientKneeOJSM2015")
      const mCamelAuthor = base.match(/^([A-Z][a-z]{2,15})-([A-Za-z0-9_]+?)((?:19[89]\d|20[0-2]\d))$/);
      if (mCamelAuthor) {
        author = mCamelAuthor[1];
        year = parseInt(mCamelAuthor[3], 10);
        title = mCamelAuthor[2].replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').trim();
      }
      // Caso 6: Año al final o embebido en el nombre (ej. "SOAP for_Orthopedics 2006", "Pin tract infection guerado 2019")
      if (!year) {
        const anyYearInName = base.match(/\b(19[6-9]\d|20[0-2]\d)\b/);
        if (anyYearInName) {
          const y = parseInt(anyYearInName[1], 10);
          if (y >= 1960 && y <= maxYear) year = y;
        }
      }
    }
  }

  // C. Extraer año desde colofón / primera página si aún no se tiene
  if (!year) {
    const colophonYear = extractYearFromColophon(lastPageText, firstPageText);
    if (colophonYear) year = colophonYear;
  }

  // D. Si el título sigue siendo un código crudo (1-s2.0-..., 10.1016@..., descarga, etc.) y hay firstPageText, extraer título de la cabecera del PDF
  const isRawCodeTitle = /^(?:1-s2\.0-|10\.\d{4,9}|00\d{6}-|[0-9a-f]{16,}|\d{3,6}[-_](?:texto|article|presentaci)|s\d{15}|jcm-\d+|descarga|download| unnamed|sin[_\s]titulo)/i.test(title);
  if (isRawCodeTitle && firstPageText && firstPageText.trim().length > 30) {
    const headerLines = firstPageText
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l.length >= 18 && l.length <= 200)
      .filter(l => !/^(?:elsevier|springer|journal\s+of|contents\s+lists|available\s+online|sciencedirect|downloaded\s+from|copyright|©|http|www\.|doi:|vol\.|volume|issue|original\s+article|review\s+article|case\s+report|art[ií]culo\s+original)/i.test(l));
    if (headerLines.length > 0) {
      title = headerLines[0].replace(/\s+/g, ' ').trim();
    }
  }

  // Limpiar artefactos residuales del título
  title = title
    .replace(/_/g, ' ')
    .replace(/\.en\.es$/i, '')
    .replace(/\s+\(\d+\)$/, '')
    .replace(/\s+/g, ' ')
    .trim();

  return {
    year,
    author: isJunkAuthor(author) ? null : author,
    title,
    doi,
    pii
  };
}

/**
 * Pilar 1: Determinación Anatómica por Scoring Ponderado Multicapa y Fronteras de Palabra (\b)
 */
function determineAnatomicalDestination({ filename, title, firstPageText, fullText }) {
  const cleanTitle = stripIdiomaticFalsePositives(stripAccents(`${filename || ''} ${title || ''}`).toLowerCase());
  const cleanHeader = stripIdiomaticFalsePositives(stripAccents((firstPageText || '').substring(0, 800)).toLowerCase());
  const cleanBody = stripIdiomaticFalsePositives(stripAccents(`${firstPageText || ''} ${fullText || ''}`).toLowerCase());

  // 1. Verificar si es un Tratado / Libro General Multi-Región de Ortopedia
  const isGeneralBookInTitle = /\b(?:campbell\w*|rockwood|tachdjian\w*|miller\w*\s+review|soap\s+for\s+orthop\w*|fracture\s+classifications\s+in\s+clinical\s+practice|principios\s+biomecanicos|manual\s+secot|handbook\s+of\s+fractures|skeletal\s+trauma|ao\s+principles\s+of\s+fracture\s+management|tratado\s+de\s+cirugia\s+ortopedica|netter\w*\s+orthop\w*)\b/i.test(cleanTitle);
  const hasSpecificRegionInTitle = /\b(?:hip|cadera|pelvis|acetabul\w*|femur|femoral|knee|rodilla|tibia\w*|ankle|tobillo|foot|pie|calcane\w*|spine|columna|cervical|lumbar|shoulder|hombro|clavic\w*|elbow|codo|humer\w*|hand|mano|wrist|muneca|scaphoid|escafoides|radius|radio)\b/i.test(cleanTitle);

  if (isGeneralBookInTitle && !hasSpecificRegionInTitle) {
    return { primary: 'Libros', multi: ['Temas generales'], score: 120, confidence: 'HIGH_BOOK_TREATISE' };
  }

  // 2. Politrauma, Control de Daños y Reanimación en Título/Cabecera -> Temas generales
  if (/\b(?:polytrauma|politrauma\w*|damage\s+control\s+orthop\w*|control\s+de\s+danos|mangled\s+extremity|early\s+appropriate\s+care|atls)\b/i.test(cleanTitle + ' ' + cleanHeader)) {
    const multi = [];
    if (/\b(?:pelvi\w*|pelvic\s+packing)\b/i.test(cleanTitle)) multi.push('Cadera y Pelvis');
    if (/\b(?:femur|femoral)\b/i.test(cleanTitle)) multi.push('Femur');
    return { primary: 'Temas generales', multi, score: 100, confidence: 'HIGH_POLYTRAUMA' };
  }

  // 3. Evaluar Puntuación Ponderada por Categoría Anatómica
  // Pesos: Título (x6), Cabecera Pág 1 (x3), Cuerpo (x1)
  const scores = {};
  for (const rule of ANATOMICAL_SCORING_RULES) {
    let score = 0;

    const titleHigh = (cleanTitle.match(rule.highSpecificity) || []).length;
    const titleGen = (cleanTitle.match(rule.generalTerms) || []).length;
    const titleAo = rule.aoCodes ? (cleanTitle.match(rule.aoCodes) || []).length : 0;

    const headerHigh = (cleanHeader.match(rule.highSpecificity) || []).length;
    const headerGen = (cleanHeader.match(rule.generalTerms) || []).length;
    const headerAo = rule.aoCodes ? (cleanHeader.match(rule.aoCodes) || []).length : 0;

    const bodyHigh = Math.min((cleanBody.match(rule.highSpecificity) || []).length, 8);
    const bodyGen = Math.min((cleanBody.match(rule.generalTerms) || []).length, 6);

    score += (titleHigh * 65) + (titleGen * 45) + (titleAo * 70);
    score += (headerHigh * 25) + (headerGen * 15) + (headerAo * 30);
    score += (bodyHigh * 6) + (bodyGen * 3);

    if (score > 0) {
      scores[rule.category] = score;
    }
  }

  // Ordenar categorías de mayor a menor puntaje
  const ranked = Object.entries(scores).sort((a, b) => b[1] - a[1]);

  if (ranked.length === 0 || ranked[0][1] < 12) {
    return { primary: 'Temas generales', multi: [], score: 0, confidence: 'DEFAULT_GENERAL' };
  }

  let primaryCategory = ranked[0][0];
  const topScore = ranked[0][1];

  // Desempate inteligente: si "Abordajes", "Materiales Osteosintesis" o "Reconstructiva" empatan con una región anatómica específica en el título,
  // pero el título es primordialmente de una región anatómica, dar prioridad a la región o crear copia multi-tópica
  const multi = [];
  if (ranked.length > 1) {
    const secondCat = ranked[1][0];
    const secondScore = ranked[1][1];
    if (secondScore >= topScore * 0.55 && secondScore >= 35) {
      multi.push(secondCat);
    }
  }

  if (/\b(?:surgical\s+approach\w*|abordaje\w*\s+quirurgico\w*|vias?\s+de\s+acceso)\b/i.test(cleanTitle) && primaryCategory !== 'Abordajes' && !multi.includes('Abordajes')) {
    multi.push('Abordajes');
  }

  return {
    primary: primaryCategory,
    multi: multi.slice(0, 2),
    score: topScore,
    confidence: topScore >= 45 ? 'HIGH' : 'MEDIUM'
  };
}

/**
 * Clasificación y estandarización quirúrgica de alta precisión (Reglas Especializadas + Heurísticas)
 */
function analyzeSpecializedDocument({ filename, firstPageText, lastPageText, fullText }) {
  const combinedText = `${filename || ''} ${firstPageText || ''} ${lastPageText || ''} ${fullText || ''}`;
  const norm = stripAccents(combinedText).toLowerCase();
  const { surgical, learned } = loadRules();

  // 1. Verificar si existe resolución previa aprendida
  const learnedMatch = findLearnedMatch(combinedText, learned);
  if (learnedMatch) {
    return {
      matched: true,
      strategy: 'AUTOLEARNING_MEMORY',
      ruleId: learnedMatch.id,
      targetFolder: learnedMatch.target_folder,
      standardName: learnedMatch.naming_format,
      notes: `Resuelto vía autoaprendizaje previo (${learnedMatch.learned_from})`
    };
  }

  // 2. Catálogos Comerciales y Técnicas Quirúrgicas de Fabricantes
  const commRule = surgical.commercial_catalogs;
  if (commRule) {
    const foundManufacturer = commRule.known_manufacturers.find(m => {
      const mNorm = stripAccents(m).toLowerCase();
      const regex = new RegExp(`\\b${mNorm.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i');
      return regex.test(norm);
    });
    const isCommercialDoc = commRule.triggers.some(tr => norm.includes(stripAccents(tr).toLowerCase()));

    if (foundManufacturer && isCommercialDoc) {
      const year = extractYearFromColophon(lastPageText, firstPageText) || new Date().getFullYear();
      let docType = 'Técnica quirúrgica';
      if (norm.includes('technique guide')) docType = 'Technique Guide';
      else if (norm.includes('catalogo') || norm.includes('catálogo')) docType = 'Catálogo';

      let cleanTitle = String(filename || '').replace(/\.pdf$/i, '').trim();
      const suggested = `${year} - ${foundManufacturer} - ${cleanTitle} [${docType}].pdf`;
      return {
        matched: true,
        strategy: 'COMMERCIAL_SURGICAL_CATALOG',
        ruleId: commRule.id,
        manufacturer: foundManufacturer,
        year: year,
        targetFolder: commRule.target_folder,
        docType: docType,
        standardName: suggested,
        suggestedName: suggested
      };
    }
  }

  // 3. Extractos de Capítulos AO
  const aoChapRule = surgical.ao_chapter_extract;
  if (aoChapRule && aoChapRule.triggers.some(tr => norm.includes(stripAccents(tr).toLowerCase()))) {
    if (norm.includes('evaluation/classification of closed and open injuries') || norm.includes('soft-tissue injury')) {
      const suggested = 'Capitulo AO, Norbert P. Südkamp, Soft-tissue injury pathophysiology and its influence on fracture management.pdf';
      return {
        matched: true,
        strategy: 'AO_CHAPTER_EXTRACT',
        ruleId: aoChapRule.id,
        targetFolder: aoChapRule.target_folder,
        author: 'Norbert P. Südkamp',
        topic: 'Soft-tissue injury pathophysiology and its influence on fracture management',
        standardName: suggested,
        suggestedName: suggested
      };
    }
  }

  // 4. Extractos de Manuales AO Foundation
  const aoManRule = surgical.ao_manual_extract;
  if (aoManRule && aoManRule.triggers.some(tr => norm.includes(stripAccents(tr).toLowerCase()))) {
    const suggested = 'Manual AO Foundation, Emanuel Gautier, Laboratorio de habilidades AO.pdf';
    return {
      matched: true,
      strategy: 'AO_MANUAL_EXTRACT',
      ruleId: aoManRule.id,
      targetFolder: aoManRule.target_folder,
      author: 'Emanuel Gautier',
      topic: 'Laboratorio de habilidades AO',
      standardName: suggested,
      suggestedName: suggested
    };
  }

  // 5. Atlas y Obras Multivolumen Clásicas
  const atlasRule = surgical.multi_volume_atlas;
  if (atlasRule && atlasRule.triggers.some(tr => norm.includes(stripAccents(tr).toLowerCase()))) {
    const isVol2 = norm.includes('volumen 2') || norm.includes('extremidad inferior');
    const isConsolidated = norm.includes('667072418') || (norm.includes('volumen 1') && norm.includes('volumen 2'));

    if (isConsolidated) {
      const suggested = 'J. Miquel Sales, Atlas de Osteosíntesis, Obra Completa Extremidad Superior e Inferior.pdf';
      return {
        matched: true,
        strategy: 'CONSOLIDATED_MASTER_ATLAS',
        ruleId: atlasRule.id,
        targetFolder: atlasRule.target_folder,
        author: 'J. Miquel Sales',
        title: 'Atlas de Osteosíntesis',
        volume: 'Obra Completa (Vol 1 y 2)',
        standardName: suggested,
        suggestedName: suggested,
        isMasterConsolidated: true
      };
    }

    if (isVol2) {
      const suggested = 'J. Miquel Sales, Atlas de Osteosíntesis, Volumen 2 Extremidad Inferior.pdf';
      return {
        matched: true,
        strategy: 'MULTI_VOLUME_PARTIAL',
        ruleId: atlasRule.id,
        targetFolder: atlasRule.target_folder,
        author: 'J. Miquel Sales',
        title: 'Atlas de Osteosíntesis',
        volume: 'Volumen 2 Extremidad Inferior',
        standardName: suggested,
        suggestedName: suggested,
        consolidationCheckNeeded: true
      };
    }
  }

  return { matched: false };
}

/**
 * Pilar 6: Método de autoaprendizaje dinámico 100% Idempotente
 * Verifica si la firma ya existe antes de crear un nuevo registro en learned_rules.json
 */
function recordLearnedRule(ruleData) {
  const { learned } = loadRules();
  const normSig = stripAccents(ruleData.signature || '').toLowerCase().trim();

  // Verificar si ya existe una regla con la misma firma normalizada
  const existingIdx = learned.findIndex(item => stripAccents(item.signature || '').toLowerCase().trim() === normSig);
  if (existingIdx !== -1) {
    learned[existingIdx] = {
      ...learned[existingIdx],
      manufacturer: ruleData.manufacturer || learned[existingIdx].manufacturer || null,
      doc_type: ruleData.doc_type || learned[existingIdx].doc_type || null,
      author: ruleData.author || learned[existingIdx].author || null,
      target_folder: ruleData.target_folder || learned[existingIdx].target_folder,
      naming_format: ruleData.naming_format || learned[existingIdx].naming_format,
      learned_from: ruleData.learned_from || learned[existingIdx].learned_from || 'Resolución asistida por Gestor de Contenido'
    };
    fs.writeFileSync(LEARNED_RULES_PATH, JSON.stringify({ version: '1.1.0', learned_resolutions: learned }, null, 2), 'utf8');
    return learned[existingIdx];
  }

  const newId = `LEARNED-${String(learned.length + 1).padStart(3, '0')}`;
  const entry = {
    id: newId,
    signature: ruleData.signature,
    manufacturer: ruleData.manufacturer || null,
    doc_type: ruleData.doc_type || null,
    author: ruleData.author || null,
    target_folder: ruleData.target_folder,
    naming_format: ruleData.naming_format,
    learned_from: ruleData.learned_from || 'Resolución asistida por Gestor de Contenido',
    date_learned: new Date().toISOString()
  };

  learned.push(entry);
  fs.writeFileSync(LEARNED_RULES_PATH, JSON.stringify({ version: '1.1.0', learned_resolutions: learned }, null, 2), 'utf8');
  return entry;
}

module.exports = {
  analyzeSpecializedDocument,
  determineAnatomicalDestination,
  extractEnhancedMetadata,
  evaluateOrthopedicScope,
  extractYearFromColophon,
  sanitizeAndShortenSemantic,
  isJunkAuthor,
  recordLearnedRule,
  loadRules
};
