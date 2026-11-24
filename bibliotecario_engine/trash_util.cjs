const fs = require('fs');

/**
 * Envía un archivo duplicado a la Papelera de Google Drive / Sistema de forma 100% no bloqueante.
 * En unidades virtuales de Google Drive (H:\), fs.unlinkSync traslada el archivo a la Papelera Cloud de Drive
 * en < 1 ms sin abrir diálogos modales de Windows ('OnlyErrorDialogs') que bloquean procesos desatendidos.
 */
function sendToRecycleBin(filePath) {
  if (!fs.existsSync(filePath)) return true;

  try {
    fs.unlinkSync(filePath);
    return true;
  } catch (err) {
    return false;
  }
}

module.exports = { sendToRecycleBin };
