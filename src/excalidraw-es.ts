export const excalidrawOverlayVersion = "0.18.1";

type Catalog = { [key: string]: string | Catalog };

const spanishOverlay: Record<string, string> = {
  "labels.changeStroke": "Cambiar el color del trazo",
  "labels.changeBackground": "Cambiar el color de fondo",
  "labels.arrowhead_crowfoot_many": "Pata de cuervo (muchos)",
  "labels.arrowhead_crowfoot_one": "Pata de cuervo (uno)",
  "labels.arrowhead_crowfoot_one_or_many": "Pata de cuervo (uno o muchos)",
  "labels.more_options": "Más opciones",
  "labels.arrowtypes": "Tipo de flecha",
  "labels.arrowtype_sharp": "Flecha recta",
  "labels.arrowtype_round": "Flecha curva",
  "labels.arrowtype_elbowed": "Flecha acodada",
  "labels.clearCanvas": "Limpiar lienzo",
  "labels.toggleGrid": "Mostrar u ocultar cuadrícula",
  "labels.loadScene": "Cargar escena desde un archivo",
  "labels.showFonts": "Mostrar el selector de fuentes",
  "labels.theme": "Tema",
  "labels.link.hint": "Escribe o pega aquí el enlace",
  "labels.link.goToElement": "Ir al elemento de destino",
  "labels.lineEditor.editArrow": "Editar flecha",
  "labels.followUs": "Síguenos",
  "labels.discordChat": "Chat de Discord",
  "labels.zoomToFitViewport": "Ajustar al área visible",
  "labels.zoomToFitSelection": "Ajustar a la selección",
  "labels.zoomToFit": "Ajustar a todos los elementos",
  "labels.installPWA": "Instalar Excalidraw en este dispositivo (PWA)",
  "labels.autoResize": "Activar el ajuste automático del tamaño del texto",
  "labels.imageCropping": "Recorte de imagen",
  "labels.unCroppedDimension": "Dimensión sin recortar",
  "labels.copyElementLink": "Copiar enlace al objeto",
  "labels.linkToElement": "Enlazar con un objeto",
  "labels.wrapSelectionInFrame": "Incluir la selección en un marco",
  "elementLink.title": "Enlace al objeto",
  "elementLink.desc": "Haz clic en una figura del lienzo o pega un enlace.",
  "elementLink.notFound": "No se ha encontrado el objeto enlazado en el lienzo.",
  "search.title": "Buscar en el lienzo",
  "search.noMatch": "No se han encontrado coincidencias…",
  "search.singleResult": "resultado",
  "search.multipleResults": "resultados",
  "search.placeholder": "Buscar texto en el lienzo…",
  "buttons.copyLink": "Copiar enlace",
  "buttons.systemMode": "Modo del sistema",
  "buttons.embed": "Activar o desactivar la inserción",
  "errors.saveLibraryError": "No se ha podido guardar la biblioteca en el almacenamiento. Guarda la biblioteca en un archivo local para no perder los cambios.",
  "errors.imageToolNotSupported": "Las imágenes están desactivadas.",
  "errors.brave_measure_text_error.line4": "Si desactivar esta opción no corrige la visualización del texto, abre una <issueLink>incidencia</issueLink> en nuestro GitHub o escríbenos en <discordLink>Discord</discordLink>",
  "errors.libraryElementTypeError.embeddable": "Los elementos insertables no se pueden añadir a la biblioteca.",
  "errors.libraryElementTypeError.image": "Próximamente podrás añadir imágenes a la biblioteca.",
  "toolBar.frame": "Herramienta de marco",
  "element.rectangle": "Rectángulo",
  "element.diamond": "Rombo",
  "element.ellipse": "Elipse",
  "element.arrow": "Flecha",
  "element.line": "Línea",
  "element.freedraw": "Dibujo a mano alzada",
  "element.text": "Texto",
  "element.image": "Imagen",
  "element.group": "Grupo",
  "element.frame": "Marco",
  "element.magicframe": "Boceto a código",
  "element.embeddable": "Contenido web insertado",
  "element.selection": "Selección",
  "element.iframe": "IFrame",
  "hints.dismissSearch": "Pulsa Escape para cerrar la búsqueda",
  "hints.arrowTool": "Haz clic para empezar a colocar varios puntos o arrastra para crear una sola línea. Pulsa de nuevo {{arrowShortcut}} para cambiar el tipo de flecha.",
  "hints.createFlowchart": "Mantén pulsado CtrlOrCmd y una tecla de flecha para crear un diagrama de flujo",
  "hints.enterCropEditor": "Haz doble clic en la imagen o pulsa ENTER para recortarla",
  "hints.leaveCropEditor": "Haz clic fuera de la imagen o pulsa ENTER o ESCAPE para terminar el recorte",
  "shareDialog.or": "O",
  "helpDialog.click": "clic",
  "helpDialog.createFlowchart": "Crear un diagrama de flujo a partir de un elemento genérico",
  "helpDialog.navigateFlowchart": "Navegar por un diagrama de flujo",
  "helpDialog.cropStart": "Recortar imagen",
  "helpDialog.cropFinish": "Terminar el recorte de imagen",
  "imageExportDialog.tooltip.embedScene": "Los datos de la escena se guardarán en el archivo PNG/SVG exportado para poder restaurarla.\nAumentará el tamaño del archivo exportado.",
  "stats.shapes": "Figuras",
  "stats.fullTitle": "Propiedades del lienzo y de las figuras",
  "stats.generalStats": "General",
  "stats.elementProperties": "Propiedades de la figura",
  "toast.copyToClipboardAsSvg": "Se ha copiado {{exportSelection}} al portapapeles como SVG\n({{exportColorScheme}})",
  "toast.unableToEmbed": "Actualmente no se permite insertar esta URL. Abre una incidencia en GitHub para solicitar que se autorice",
  "toast.unrecognizedLinkFormat": "El enlace insertado no tiene el formato esperado. Prueba a pegar el código de inserción que proporciona el sitio de origen",
  "toast.elementLinkCopied": "Enlace copiado al portapapeles",
  "colorPicker.shades": "Tonos",
  "colorPicker.noShades": "No hay tonos disponibles para este color",
  "overwriteConfirm.action.exportToImage.description": "Exporta los datos de la escena como una imagen que podrás volver a importar.",
  "overwriteConfirm.action.excalidrawPlus.title": "Excalidraw+",
  "overwriteConfirm.action.excalidrawPlus.description": "Guarda la escena en tu espacio de trabajo de Excalidraw+.",
  "overwriteConfirm.modal.loadFromFile.description": "Cargar un archivo <bold>reemplazará el contenido actual</bold>.<br></br>Puedes crear primero una copia de seguridad del dibujo con una de las opciones siguientes.",
  "quickSearch.placeholder": "Búsqueda rápida",
  "fontList.badge.old": "antigua",
  "fontList.sceneFonts": "En esta escena",
  "fontList.availableFonts": "Fuentes disponibles",
  "fontList.empty": "No se han encontrado fuentes",
  "userList.empty": "No se han encontrado usuarios",
  "userList.hint.text": "Haz clic en un usuario para seguirlo",
  "userList.hint.followStatus": "Estás siguiendo a este usuario",
  "userList.hint.inCall": "El usuario está en una llamada de voz",
  "userList.hint.micMuted": "El micrófono del usuario está silenciado",
  "userList.hint.isSpeaking": "El usuario está hablando",
  "commandPalette.title": "Paleta de comandos",
  "commandPalette.shortcuts.select": "Seleccionar",
  "commandPalette.shortcuts.confirm": "Confirmar",
  "commandPalette.shortcuts.close": "Cerrar",
  "commandPalette.recents": "Usados recientemente",
  "commandPalette.search.placeholder": "Busca menús, comandos y funciones poco conocidas",
  "commandPalette.search.noMatch": "No hay comandos que coincidan…",
  "commandPalette.itemNotAvailable": "El comando no está disponible…",
  "commandPalette.shortcutHint": "Para abrir la paleta de comandos, usa {{shortcut}}",
};

// Spanish cognates, product names, and literal format/HTML identifiers stay unchanged.
const unchanged: Record<string, true> = {
  "labels.normal": true,
  "labels.zigzag": true,
  "errorDialog.title": true,
  "helpDialog.editor": true,
  "stats.total": true,
  "stats.generalStats": true,
  "imageExportDialog.button.exportToPng": true,
  "imageExportDialog.button.exportToSvg": true,
  "element.iframe": true,
  "overwriteConfirm.action.excalidrawPlus.title": true,
};
const placeholders = (text: string) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(match => match[1]).sort().join(",");
const tags = (text: string) => [...text.matchAll(/<\/?[\w]+\s*\/?>/g)].map(match => match[0]).sort().join(",");

export function overlayExcalidrawSpanish(english: Catalog, spanish: Catalog): Catalog {
  const result = structuredClone(spanish);
  for (const [key, value] of Object.entries(spanishOverlay)) {
    const parts = key.split("."), leaf = parts.pop()!;
    let target = result, source = english;
    for (const part of parts) {
      const branch = source[part];
      if (!branch || typeof branch !== "object") throw new Error(`Unknown Excalidraw overlay key: ${key}`);
      source = branch;
      if (target[part] === undefined) target[part] = {};
      const translated = target[part];
      if (!translated || typeof translated !== "object") throw new Error(`Invalid Excalidraw Spanish catalog branch: ${key}`);
      target = translated;
    }
    const original = source[leaf];
    if (typeof original !== "string") throw new Error(`Unknown Excalidraw overlay key: ${key}`);
    if (placeholders(value) !== placeholders(original) || tags(value) !== tags(original)) {
      throw new Error(`Excalidraw Spanish overlay changes placeholders or markup: ${key}`);
    }
    target[leaf] = value;
  }
  function validate(source: Catalog, translated: Catalog, prefix: string) {
    for (const [part, value] of Object.entries(source)) {
      const key = prefix ? `${prefix}.${part}` : part, actual = translated[part];
      if (typeof value === "string") {
        if (typeof actual !== "string" || !actual || placeholders(actual) !== placeholders(value)) {
          throw new Error(`Incomplete Excalidraw Spanish translation: ${key}`);
        }
        if (/[A-Za-z]/.test(value) && actual === value && !unchanged[key]) {
          throw new Error(`English left in Excalidraw Spanish translation: ${key}`);
        }
      } else {
        if (!actual || typeof actual !== "object") throw new Error(`Missing Excalidraw Spanish section: ${key}`);
        validate(value, actual, key);
      }
    }
  }
  validate(english, result, "");
  return result;
}
