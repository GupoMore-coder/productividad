import sqlite3, os, shutil, tempfile, csv, re, json
from datetime import datetime

# 1. Connect to Drive metadata SQLite to map filenames to Google Drive File IDs
src = os.path.expandvars(r'%LOCALAPPDATA%\Google\DriveFS\104927973287905570181\metadata_sqlite_db')
tmp = os.path.join(tempfile.gettempdir(), 'drive_meta_catalog_v2.db')
drive_id_map = {}

if os.path.exists(src):
    shutil.copy2(src, tmp)
    if os.path.exists(src + '-wal'):
        shutil.copy2(src + '-wal', tmp + '-wal')
    conn = sqlite3.connect(tmp)
    cur = conn.cursor()
    items = cur.execute("SELECT id, local_title, file_size FROM items WHERE is_folder = 0 AND trashed = 0").fetchall()
    for did, title, size in items:
        if title:
            drive_id_map[title.strip()] = did
    conn.close()
    for f in [tmp, tmp + '-wal', tmp + '-shm']:
        if os.path.exists(f):
            try: os.remove(f)
            except: pass

print(f"Loaded {len(drive_id_map)} titles with Drive IDs from SQLite DB.")

# 2. AO Keywords with strict word boundaries (\b) to prevent lexical collisions (e.g. Engi-neer or author Smith)
AO_RULES = [
    (r"\b(?:femur\s+proximal|fémur\s+proximal|proximal\s+femur|trocant\w*|subtrocant\w*|cuello\s+femoral|femoral\s+neck|fractura\w*\s+de\s+cadera|hip\s+fractur\w*|pauwels|garden|ao\s*31|31-[a-c])\b", "AO 31 (Fémur Proximal)"),
    (r"\b(?:diafisis\s+femoral|diáfisis\s+femoral|femoral\s+shaft|ao\s*32|32-[a-c])\b", "AO 32 (Fémur Diafisario)"),
    (r"\b(?:femur\s+distal|fémur\s+distal|distal\s+femur|supracondil\w*\s+fem\w*|hoffa|ao\s*33|33-[a-c])\b", "AO 33 (Fémur Distal)"),
    (r"\b(?:rotula|rótula|patella\w*|ao\s*34|34-[a-c])\b", "AO 34 (Rótula)"),
    (r"\b(?:platillo\w*\s+tibial\w*|meseta\s+tibial|tibial\s+plateau|schatzker|ao\s*41|41-[a-c])\b", "AO 41 (Tibia Proximal)"),
    (r"\b(?:diafisis\s+tibial|diáfisis\s+tibial|tibial\s+shaft|ao\s*42|42-[a-c])\b", "AO 42 (Tibia Diafisaria)"),
    (r"\b(?:pilon\s+tibial|pilón\s+tibial|tibial\s+pilon|distal\s+tibia|tibia\s+distal|ao\s*43|43-[a-c])\b", "AO 43 (Tibia Distal / Pilón)"),
    (r"\b(?:maleol\w*|malleol\w*|fractura\w*\s+de\s+tobillo|ankle\s+fractur\w*|weber\s+[abc]|laughe[-\s]hansen|ao\s*44|44-[a-c])\b", "AO 44 (Tobillo / Maleolar)"),
    (r"\b(?:humero\s+proximal|húmero\s+proximal|proximal\s+humer\w*|neer\s+(?:classif\w*|fractur\w*|type|part)|clasificacion\s+de\s+neer|ao\s*11|11-[a-c])\b", "AO 11 (Húmero Proximal)"),
    (r"\b(?:diafisis\s+humeral|diáfisis\s+humeral|humeral\s+shaft|holstein[-\s]lewis|ao\s*12|12-[a-c])\b", "AO 12 (Húmero Diafisario)"),
    (r"\b(?:humero\s+distal|húmero\s+distal|distal\s+humer\w*|supracondylar\s+humer\w*|supracondilea\s+humeral|gartland|ao\s*13|13-[a-c])\b", "AO 13 (Húmero Distal)"),
    (r"\b(?:radio\s+proximal|olecranon|olécranon|cupula\s+radial|cúpula\s+radial|radial\s+head|mason\s+type|monteggia|ao\s*21|21-[a-c])\b", "AO 21 (Radio/Cúbito Proximal)"),
    (r"\b(?:radio\s+distal|distal\s+radius|colles|smith['’]?s?\s+fractur\w*|fractura\s+de\s+smith|barton|galeazzi|ao\s*23|23-[a-c])\b", "AO 23 (Radio Distal)"),
    (r"\b(?:anillo\s+pelvico|pelvic\s+ring|fractura\w*\s+de\s+pelvis|pelvic\s+fractur\w*|acetabul\w*|judet|letournel|tile|young[-\s]burgess|ao\s*61|ao\s*62)\b", "AO 61 / 62 (Pelvis y Acetábulo)"),
    (r"\b(?:columna\s+(?:cervical|toracica|lumbar|vertebral)|cervical\s+spine|thoracolumbar|toracolumbar|lumbar\s+spine|espondilolistesis|escoliosis|scoliosis|ao\s*spine|ao\s*5[0-3])\b", "AO Spine (Columna Vertebral)")
]

MESH_RULES = [
    (r"\b(?:artroplast\w*|arthroplast\w*|prosthes\w*|replacement|protesis|prótesis)\b", "Arthroplasty, Replacement; Joint Prosthesis"),
    (r"\b(?:artroscop\w*|arthroscop\w*)\b", "Arthroscopy; Minimally Invasive Surgical Procedures"),
    (r"\b(?:osteosintesis|osteosynthesis|internal\s+fixation|plating|nailing|clavo\w*|placa\w*)\b", "Fracture Fixation, Internal; Bone Plates; Bone Nails"),
    (r"\b(?:fijacion\s+externa|fijador\s+externo|external\s+fixat\w*|ilizarov|hexapod\w*)\b", "External Fixators; Fracture Fixation"),
    (r"\b(?:infeccion\w*|infection\w*|osteomielitis|osteomyelitis|septic|biofilm|antibiotic\w*)\b", "Osteomyelitis; Surgical Wound Infection; Anti-Bacterial Agents"),
    (r"\b(?:pseudoartrosis|nonunion|non[-\s]union|malunion)\b", "Fractures, Ununited; Bone Regeneration"),
    (r"\b(?:osteotom\w*|tomofix)\b", "Osteotomy; Bone Realignment"),
    (r"\b(?:ligamento\s+cruzado|acl|pcl|cruciate)\b", "Anterior Cruciate Ligament Injuries; Reconstruction"),
    (r"\b(?:manguito\s+rotador|rotator\s+cuff)\b", "Rotator Cuff Injuries; Tendon Repair"),
    (r"\b(?:abordaje\w*|surgical\s+approach\w*|vias?\s+de\s+acceso)\b", "Orthopedic Procedures; Surgical Exposure")
]

JUNK_AUTHOR_RE = re.compile(r'^(?:s-a|s/a|n/a|na|none|null|undefined|unknown|desconocido|autor|author|user|usuario|admin|windows user|microsoft office user|m\s+aa|maa|pptxgenjs(?:\s+presentation)?|powerpoint|presentacion\d*|presentation\d*|axial|coronal|sagital|descarga|download|doris\s+mariana|jornadapons)$', re.I)

def is_junk_author(a):
    if not a: return True
    c = a.strip()
    if len(c) < 2 or len(c) > 85: return True
    if JUNK_AUTHOR_RE.match(c): return True
    if c.isdigit(): return True
    return False

def infer_meta(filename, rel_folder):
    ext = os.path.splitext(filename)[1].lower()
    base = os.path.splitext(filename)[0].strip()
    is_pres_ext = ext in ['.pptx', '.ppt', '.pptm', '.ppsx', '.pps']

    year = ""
    author = ""
    title = base
    doc_type = "Artículo Original"
    ao_class = "N/A"
    mesh_terms = "Orthopedics; Traumatology"

    # 1. Extract Year, Author, Title
    if re.match(r'^Ateneo\s*-', base, re.I):
        parts = [p.strip() for p in re.split(r'\s+-\s+', base)]
        if len(parts) >= 3 and re.match(r'^(?:19|20)\d{2}$', parts[1]):
            year = parts[1]
            title = parts[2]
            cand_auth = parts[3] if len(parts) >= 4 else "Servicio Ortopedia"
            author = "Servicio Ortopedia" if is_junk_author(cand_auth) else cand_auth
        elif len(parts) >= 2:
            title = " - ".join(parts[1:])
            author = "Servicio Ortopedia"
    elif base.startswith("EMC - "):
        m2 = re.match(r'^EMC\s*-\s*((?:19|20)\d{2})\s*-\s*(.+)$', base)
        if m2:
            year = m2.group(1)
            author = "Encyclopédie Médico-Chirurgicale"
            title = m2.group(2).strip()
        else:
            author = "Encyclopédie Médico-Chirurgicale"
            title = base
    elif base.startswith("Capitulo AO"):
        author = "AO Foundation"
    elif base.startswith("Manual AO"):
        author = "AO Foundation"
    else:
        m = re.match(r'^((?:19|20)\d{2})\s+-\s+(.+?)\s+-\s+(.+)$', base) or re.match(r'^((?:19|20)\d{2})\s*-\s*([^-]+)\s*-\s*(.+)$', base)
        if m:
            year = m.group(1)
            cand_auth = m.group(2).strip()
            author = "" if is_junk_author(cand_auth) else cand_auth
            title = m.group(3).strip()

    # Rescue year from filename if still missing or invalid (e.g. 1900 or 1904 Mac epoch)
    if not year or not year.isdigit() or int(year) < 1950 or int(year) > 2027:
        ym = re.search(r'\b(19[6-9]\d|20[0-2]\d)\b', base)
        year = ym.group(1) if ym else "2024"

    # 2. Infer Category
    category = "Temas generales"
    if rel_folder:
        parts = rel_folder.split(os.sep)
        if parts and parts[0]:
            category = parts[0]
            if category.lower() == "zpresentaciones":
                category = "Ateneos y Conferencias"

    # Clean fallback for Author (Zero empty authors, Zero S-A, Zero personal Windows usernames on presentations)
    if is_pres_ext and author not in ["Univ. de Cartagena", "Inst. Roosevelt", "AO Foundation", "SECOT", "SVCOT", "SCCOT", "Servicio Ortopedia"]:
        author = "Servicio Ortopedia"
    elif not author or is_junk_author(author):
        if category == "EMC Ortopedia":
            author = "Encyclopédie Médico-Chirurgicale"
        elif category == "Libros":
            author = "Tratado Ortopédico"
        elif category == "Catálogos de Materiales ortopédicos":
            author = "Guía Quirúrgica Oficial"
        elif is_pres_ext or category == "Ateneos y Conferencias":
            author = "Servicio Ortopedia"
        else:
            author = "Revisión Clínica"

    # 3. Decoupled DocType Inference (Pilar 5)
    norm = (filename + " " + rel_folder).lower()
    if is_pres_ext or re.match(r'^ateneo\s*-', base, re.I) or (category == "Ateneos y Conferencias" and is_pres_ext):
        doc_type = "Presentación de Ateneo Clínico"
    elif category == "Libros" or re.search(r'\b(?:libro|tratado|textbook|atlas\s+de|campbell|rockwood|tachdjian|insall)\b', norm):
        doc_type = "Tratado / Libro de Referencia"
    elif category == "EMC Ortopedia" or re.search(r'\bemc\b', base.lower()):
        doc_type = "Fascículo EMC (Elsevier)"
    elif category == "Catálogos de Materiales ortopédicos" or re.search(r'\b(?:tecnica\s+quirurgica|técnica\s+quirúrgica|technique\s+guide|surgical\s+technique|catalogo|catálogo)\b', norm):
        doc_type = "Técnica Quirúrgica / Catálogo"
    elif base.startswith("Capitulo AO"):
        doc_type = "Capítulo de Tratado AO"
    elif base.startswith("Manual AO"):
        doc_type = "Manual Quirúrgico AO"
    elif re.search(r'\b(?:guia\s+de\s+practica|clinical\s+practice\s+guideline|guideline\w*|protocolo|consenso)\b', norm):
        doc_type = "Guía de Práctica Clínica"
    elif re.search(r'\b(?:systematic\s+review|meta[-\s]analysis|revision\s+sistematica|revisión\s+sistemática|metaanalisis)\b', norm):
        doc_type = "Revisión Sistemática / Meta-análisis"
    elif category == "Ateneos y Conferencias":
        doc_type = "Bibliografía de Ateneo Clínico"

    # 4. Infer AO Classification with strict word boundaries (\b)
    for pat, ao in AO_RULES:
        if re.search(pat, norm, re.I):
            ao_class = ao
            break

    # 5. Infer MeSH terms
    found_mesh = []
    for pat, m in MESH_RULES:
        if re.search(pat, norm, re.I):
            found_mesh.append(m)
    if found_mesh:
        mesh_terms = " | ".join(found_mesh)

    return year, author, title, category, doc_type, ao_class, mesh_terms

# 3. Scan H:\Mi unidad\Información Ortopedia
ROOT = r'H:\Mi unidad\Información Ortopedia'
records = []
today = datetime.now().strftime("%Y-%m-%d")

EXCLUDED_TOP_FOLDERS = {'_bibliotecario', '_cuarentena_revision', '_cuarentena_no_medico', 'zbitacoras'}

def get_long_path(p):
    if not p.startswith('\\\\?\\'):
        return '\\\\?\\' + os.path.abspath(p)
    return p

for r, d, files in os.walk(ROOT):
    rel = os.path.relpath(r, ROOT)
    if rel == ".": rel = ""
    top_folder = rel.split(os.sep)[0].lower() if rel else ""
    if top_folder in EXCLUDED_TOP_FOLDERS:
        continue

    for f in sorted(files):
        if f.startswith('~$') or f.startswith('.~') or f.lower() == 'desktop.ini':
            continue
        if f.lower().endswith('.en.es.pdf'):
            continue
        ext = os.path.splitext(f)[1].lower()
        if ext in ['.pdf', '.pptx', '.ppt', '.pptm', '.ppsx']:
            full_path = os.path.join(r, f)
            try:
                size = os.path.getsize(get_long_path(full_path))
            except Exception:
                size = 0
            if size < 500:
                continue

            drive_id = drive_id_map.get(f.strip(), "PENDIENTE_SYNC")
            status_drive = "CLOUD_ACTIVO" if drive_id != "PENDIENTE_SYNC" else "LOCAL_SOLO"

            year, author, title, category, doc_type, ao_class, mesh = infer_meta(f, rel)

            records.append({
                "filename": f,
                "full_path": full_path,
                "drive_id": drive_id,
                "year": year,
                "author": author,
                "title": title,
                "category": category,
                "doc_type": doc_type,
                "ao_class": ao_class,
                "mesh": mesh,
                "size": size,
                "status_drive": status_drive
            })

print(f"Total clean clinical records processed: {len(records)}")
with_drive_id = sum(1 for r in records if r['drive_id'] != 'PENDIENTE_SYNC')
print(f"With Drive ID: {with_drive_id} ({with_drive_id*100/max(1, len(records)):.2f}%)")

# Sort records: Year descending, then Category, then Title
def sort_key(r):
    y = int(r['year']) if str(r['year']).isdigit() else 0
    return (-y, r['category'], r['title'])

records.sort(key=sort_key)

# Assign DOC-00001 to DOC-XXXXX
json_catalog = []
for i, r in enumerate(records):
    r['id_unico'] = f"DOC-{i+1:05d}"
    json_catalog.append({
        "id": r['id_unico'],
        "driveId": r['drive_id'],
        "year": int(r['year']) if str(r['year']).isdigit() else 2024,
        "author": r['author'],
        "title": r['title'],
        "category": r['category'],
        "docType": r['doc_type'],
        "aoClass": r['ao_class'],
        "mesh": r['mesh'],
        "sizeBytes": r['size'],
        "status": r['status_drive']
    })

# Write CSVs and JSON
csv_out = r'c:\Users\ferna\Documents\Antigravity Project\bibliotecario_engine\knowledge\inventario_maestro_expandido.csv'
csv_main = r'c:\Users\ferna\Documents\Antigravity Project\bibliotecario_engine\knowledge\inventario_maestro.csv'
json_out = r'c:\Users\ferna\Documents\Antigravity Project\bibliotecario_engine\knowledge\master_catalog.json'

headers = [
    'ID_Unico', 'Drive_File_ID', 'Año', 'Autor_Principal', 'Titulo_Completo',
    'Categoria_Anatomica', 'Tipo_Documento', 'Clasificacion_AO', 'Terminos_MeSH',
    'Tamaño_Bytes', 'Hash_SHA256', 'Estado_Drive', 'Fecha_Ingreso'
]

with open(csv_out, 'w', newline='', encoding='utf-8') as cf:
    writer = csv.writer(cf, quoting=csv.QUOTE_ALL)
    writer.writerow(headers)
    for r in records:
        writer.writerow([
            r['id_unico'],
            r['drive_id'],
            r['year'],
            r['author'],
            r['title'],
            r['category'],
            r['doc_type'],
            r['ao_class'],
            r['mesh'],
            r['size'],
            '',
            r['status_drive'],
            today
        ])

shutil.copy2(csv_out, csv_main)
with open(json_out, 'w', encoding='utf-8') as jf:
    json.dump(json_catalog, jf, ensure_ascii=False, indent=2)

print(f"Generated {csv_out}, {csv_main}, and {json_out} with {len(records)} records!")
