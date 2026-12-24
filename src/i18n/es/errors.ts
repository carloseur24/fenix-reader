/**
 * Spanish messages — `errors` surface.
 * Keys keep their `errors.` prefix; merged by `./index`.
 */
export const errors = {
  'errors.generic': 'Algo salió mal. Inténtalo de nuevo.',

  'errors.libraryTimeout':
    'La base de datos de la biblioteca tarda demasiado en abrirse. Cierra las demás pestañas de fenixReader e inténtalo de nuevo.',

  'errors.deleteTimeout':
    'La base de datos de la biblioteca no responde. Cierra las demás pestañas de fenixReader e inténtalo de nuevo.',

  'errors.bookmarkSaveFailed': 'No se pudo guardar el marcador. Inténtalo de nuevo.',

  'errors.noteSaveFailed': 'No se pudo guardar la nota. Inténtalo de nuevo.',

  'errors.noteUpdateFailed': 'No se pudo actualizar la nota. Inténtalo de nuevo.',

  'errors.bookmarkDeleteFailed': 'No se pudo eliminar el marcador. Inténtalo de nuevo.',

  'errors.noteDeleteFailed': 'No se pudo eliminar la nota. Inténtalo de nuevo.',

  'errors.bookmarkInvalid': 'La posición de este marcador ya no es válida.',

  'errors.noteInvalid': 'La posición de esta nota ya no es válida.',

  'errors.pdfTooLargeTitle': 'Este PDF es demasiado grande para este dispositivo',

  'errors.pdfTooLargeBody':
    'El archivo ocupa {size}. fenixReader rasteriza cada página en un canvas y rechaza los archivos de más de {limit} antes de agotar la memoria. Conviértelo a un EPUB adaptable con ./forge pdf2epub o importa una copia más pequeña.',

  'errors.pdfNotPdfTitle': 'Este archivo no es un PDF legible',

  'errors.pdfNotPdfBody':
    'El archivo guardado no contiene una cabecera PDF. Puede que se haya renombrado o que la descarga se cortara. Vuelve a importar el PDF original desde tu dispositivo.',

  'errors.pdfEncryptedTitle': 'Este PDF está cifrado',

  'errors.pdfEncryptedBody':
    'fenixReader todavía no puede desbloquear PDF protegidos con contraseña. Abre el archivo en tu aplicación de PDF y exporta una copia desbloqueada (Imprimir → Guardar como PDF funciona) y vuelve a importarla.',

  'errors.pdfCorruptedTitle': 'Este PDF no se puede leer',

  'errors.pdfCorruptedBody':
    'El archivo parece dañado o incompleto. Vuelve a importar el original; si se abre en otro lector, guarda una copia nueva desde allí (Imprimir → Guardar como PDF) y prueba esa.',

  'errors.pdfMissingTitle': 'Falta el archivo',

  'errors.pdfMissingBody':
    'El registro de la biblioteca existe, pero no se pudieron leer sus bytes guardados. Vuelve a importar el PDF; antes puedes eliminar la entrada de la biblioteca.',

  'errors.pdfWorkerTitle': 'El motor del PDF no se inició',

  'errors.pdfWorkerBody':
    'Recarga la página. Si sigue fallando, el archivo worker de pdf.js no se cargó: puede que al despliegue le falte el recurso .mjs o que lo sirva sin un tipo MIME de JavaScript.',

  'errors.pdfEngineTitle': 'El motor del PDF no se cargó',

  'errors.pdfEngineBody':
    'No se pudo obtener el renderizador. Recarga mientras tengas conexión; tras la primera visita la aplicación guarda el motor para leer sin conexión.',

  'errors.pdfMemoryTitle': 'Esta página se quedó sin memoria',

  'errors.pdfMemoryBody':
    'Cierra otras pestañas e inténtalo de nuevo. Puede que las páginas muy grandes o complejas no quepan en este dispositivo; convertir el documento con ./forge pdf2epub lo hace mucho más ligero de leer.',

  'errors.pdfPageTooLargeTitle': 'Esta página es demasiado grande para mostrarla',

  'errors.pdfPageTooLargeBody':
    'A este tamaño la página necesita más píxeles de los que este dispositivo puede manejar. Inténtalo de nuevo con ajuste al ancho, gira la página o aleja con −.',

  'errors.pdfCancelledTitle': 'El PDF dejó de cargarse',

  'errors.pdfCancelledBody':
    'La carga se interrumpió antes de que la primera página estuviera lista. Inténtalo de nuevo; si se repite, recarga la página.',

  'errors.pdfEmptyTitle': 'Este PDF no tiene páginas',

  'errors.pdfEmptyBody':
    'El archivo se abrió pero no contiene páginas que se puedan mostrar. Puede ser un marcador de posición o una exportación dañada. Vuelve a importar el archivo original.',

  'errors.pdfGenericTitle': 'Este PDF no se abrió',

  'errors.pdfGenericBody':
    'El renderizador encontró un error inesperado. Inténtalo de nuevo, recarga la página o vuelve a importar el archivo. Si se abre en otro lector, guarda una copia nueva e importa esa.',

  'errors.pdfCanvasRefused': 'El navegador rechazó un canvas 2D para esta página.',

  'errors.dictationPermission':
    'Permite el acceso al micrófono para este sitio en los ajustes de la barra de direcciones y vuelve a pulsar el micrófono.',

  'errors.dictationNoMic':
    'No se encontró ningún micrófono: conecta uno o revisa la entrada del sistema y vuelve a pulsar el micrófono.',

  'errors.dictationNetwork':
    'El servicio de voz de este navegador necesita conexión: revisa la red y vuelve a pulsar el micrófono.',

  'errors.dictationLanguage':
    'Este navegador no puede dictar en el idioma seleccionado: elige otro idioma y vuelve a pulsar el micrófono.',

  'errors.dictationStopped':
    'El dictado se detuvo inesperadamente: pulsa el micrófono para intentarlo de nuevo.',

  'errors.dictationStart':
    'El dictado no pudo empezar: pulsa el micrófono para intentarlo de nuevo.',

  'errors.ingestUnsupported': 'Solo se pueden importar archivos EPUB y PDF.',

  'errors.ingestEmptyFile': 'Este archivo está vacío, así que no hay nada que leer.',

  'errors.ingestTooLarge':
    'Este archivo supera 64 MiB. Los libros se guardan en el navegador, así que no se puede importar aquí.',

  'errors.ingestTooSmall': 'Este archivo es demasiado pequeño para ser un EPUB.',

  'errors.ingestNotZip':
    'Este archivo no es un ZIP, así que no puede ser un EPUB. Comprueba que no sea un PDF o una página web renombrada a .epub.',

  'errors.ingestZipBomb':
    'Este EPUB contiene una entrada zip que se expande mucho más que el archivo (una bomba zip). No se abrió.',

  'errors.ingestNoPdfHeader':
    'Este archivo no tiene cabecera PDF. Puede que esté dañado o renombrado desde otro formato.',

  'errors.ingestSaveTimeout':
    'Guardar tardó demasiado. Puede que otra pestaña esté bloqueando la base de datos del navegador.',

  'errors.ingestQuota':
    'No hay suficiente espacio en este dispositivo para guardar «{title}». Elimina un libro o libera espacio y vuelve a intentarlo.',

  'errors.ingestSaveFailed': 'No se pudo guardar «{title}» en la biblioteca: {detail}',

  'errors.ingestEngineLoad':
    'El motor de EPUB no se cargó. Recarga la página e inténtalo de nuevo.',

  'errors.ingestEngineStart':
    'El motor de EPUB no pudo iniciarse. Recarga la página e inténtalo de nuevo.',

  'errors.ingestOpenTimeout': 'Abrir este EPUB tardó demasiado. Puede que el archivo esté dañado.',

  'errors.ingestOpenFailed':
    'No se pudo abrir este EPUB. Puede que esté dañado, protegido con DRM o que no sea realmente un EPUB.',

  'errors.ingestEmptySpine':
    'Este EPUB no tiene orden de lectura (spine vacío), así que no hay nada que leer.',

  'errors.ingestNoMetadata':
    'No se pudieron leer el título y el autor, así que se usa el nombre del archivo.',

  'errors.ingestNoNavigation':
    'No se pudo leer el índice. El libro se puede abrir igualmente.',

  'errors.ingestNoCover': 'No se pudo leer la imagen de portada.',

  'errors.ingestStatsWarning':
    'El libro se guardó, pero no se pudo guardar la estimación de tiempo de lectura.',

  'errors.mdEmpty': 'Este archivo Markdown está vacío, así que no hay nada que leer.',

  'errors.mdTooLarge':
    'Este archivo Markdown supera 8 MiB. Los libros se guardan en el navegador, así que no se puede importar aquí.',

  'errors.mdTooManyChapters':
    'Este archivo Markdown tiene más de 500 capítulos, demasiados para importar.',

  'errors.mdTooManyHeadings':
    'Este archivo Markdown tiene más de 5.000 encabezados, demasiados para importar.',

  'errors.mdEpubTooLarge':
    'Este archivo Markdown generaría un EPUB de más de 64 MiB, así que no se puede importar aquí.',

  'errors.mdConvertFailed':
    'No se pudo convertir este archivo Markdown en un EPUB. Comprueba que sea Markdown válido y vuelve a intentarlo.',

  'errors.mdUnsupported':
    'Este archivo no es Markdown. Solo se pueden importar así archivos .md y .markdown.',

  'errors.byokAborted': 'Se detuvo antes de que la respuesta terminara.',

  'errors.byokTimeout':
    '{provider} dejó de enviar datos durante más de un minuto. Puede que se haya cortado la conexión; inténtalo de nuevo.',

  'errors.byokParse':
    '{provider} respondió con algo que no es un flujo de chat. Revisa la URL base y el modelo en Ajustes.',

  'errors.byokAuth':
    '{provider} rechazó la clave de API (401). Abre los ajustes de Chat y sustituye la clave.',

  'errors.byokPayment':
    '{provider} dice que esta clave no tiene crédito (402). Recarga la cuenta o elige otro proveedor.',

  'errors.byokForbiddenModel':
    '{provider} bloqueó la petición (403). Puede que la clave no tenga acceso a «{model}» o que esta región esté restringida.',

  'errors.byokForbidden':
    '{provider} bloqueó la petición (403). Puede que la clave no tenga acceso a este modelo o que esta región esté restringida.',

  'errors.byokNotFoundModel':
    '{provider} no encontró el modelo «{model}» (404). Elige otro modelo o revisa la URL base en Ajustes.',

  'errors.byokNotFound':
    '{provider} no encontró el endpoint (404). Elige otro modelo o revisa la URL base en Ajustes.',

  'errors.byokRateLimit':
    '{provider} limitó esta clave (429). Vuelve a intentarlo en {wait} o cambia de modelo en Ajustes.',

  'errors.byokRateLimitNoWait':
    '{provider} limitó esta clave (429). Espera un momento y reinténtalo, o cambia de modelo en Ajustes.',

  'errors.byokTooLarge':
    '{provider} dice que la petición es demasiado grande (413). Vacía este chat para acortar el historial.',

  'errors.byokTimedOut':
    '{provider} agotó el tiempo de la petición ({status}). Inténtalo de nuevo o elige un modelo más rápido en Ajustes.',

  'errors.byokBadRequestDetail': '{provider} rechazó la petición ({status}).',

  'errors.byokBadRequest':
    '{provider} rechazó la petición ({status}). Revisa el nombre del modelo y que la conversación no sea demasiado larga.',

  'errors.byokServer':
    '{provider} tuvo un error de servidor ({status}). Inténtalo de nuevo en un momento; si persiste, elige otro modelo.',

  'errors.byokHttp':
    '{provider} devolvió HTTP {status}. Revisa la URL base y el modelo en Ajustes.',

  'errors.byokNetwork':
    'No se pudo alcanzar {provider} desde esta página; la petición del navegador fue bloqueada por CORS o la red está caída. Revisa la conexión y reinténtalo.',

  'errors.byokNetworkOllama':
    'No se pudo alcanzar {provider} desde esta página; la petición del navegador fue bloqueada por CORS o la red está caída. Revisa la conexión y reinténtalo. Ollama también necesita OLLAMA_ORIGINS configurado con el origen de esta aplicación para que el navegador pueda llamarlo.',

  'errors.byokUnknown':
    'La petición a {provider} falló. Inténtalo de nuevo; si sigue fallando, revisa los Ajustes.',

  'errors.byokWaitMoment': 'un momento',

  'errors.byokWaitSeconds': '{count} s',

  'errors.byokWaitMinutes': '{count} min',

  'errors.dictationInsecure':
    'El dictado necesita HTTPS: esta página se sirve por HTTP sin cifrar, así que el navegador bloquea el micrófono. Escribe en su lugar o abre la aplicación por HTTPS.',

  'errors.dictationUnsupported':
    'Escribe en su lugar: este navegador no tiene dictado integrado. Chrome, Edge y Chrome para Android lo admiten; en iPhone, usa la tecla de micrófono del teclado.',

  'errors.dictationPrivacy':
    'Chrome envía tu voz a Google para transcribirla; esta aplicación solo guarda el texto. El dictado se detiene cuando se oculta la pestaña o cuando Escuchar empieza a leer.',

  'errors.dictationHidden':
    'El dictado se detuvo al ocultarse la pestaña: pulsa el micrófono para continuar.',

  'errors.dictationTts':
    'El dictado se detuvo porque Escuchar empezó a leer: pulsa el micrófono para continuar.',

  'errors.speechBlocked':
    'El navegador bloqueó la voz. Pulsa Reproducir para intentarlo de nuevo.',

  'errors.speechAudioBusy':
    'Otra aplicación está usando la salida de audio. Ciérrala y pulsa Reproducir.',

  'errors.speechAudioHardware':
    'No se encontró ninguna salida de audio. Revisa el volumen del dispositivo.',

  'errors.speechNetwork':
    'Esta voz necesita conexión de red. Elige una voz sin conexión o vuelve a conectarte.',

  'errors.speechVoiceUnavailable':
    'Esa voz ya no está disponible. Elige otra voz.',

  'errors.speechLanguageUnavailable':
    'Esa voz no puede leer este idioma. Elige otra voz.',

  'errors.speechSynthesisUnavailable':
    'La síntesis de voz no está disponible en este dispositivo.',

  'errors.speechSynthesisFailed':
    'Falló la síntesis de voz. Pulsa Reproducir para reintentar.',

  'errors.speechTextTooLong':
    'Ese pasaje es demasiado largo para el navegador.',

  'errors.speechUnknown':
    'El navegador no pudo leer este pasaje. Pulsa Reproducir para reintentar.',

  'errors.speechNoSynthesis': 'Este navegador no tiene síntesis de voz.',

  'errors.speechNoText': 'No hay texto que leer en este capítulo.',

  'errors.speechStartFailed':
    'El navegador no pudo iniciar la voz. Pulsa Reproducir para reintentar.',
} as const;
