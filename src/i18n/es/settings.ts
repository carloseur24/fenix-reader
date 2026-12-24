/**
 * Spanish messages — `settings` surface.
 * Keys keep their `settings.` prefix; merged by `./index`.
 */
export const settings = {
  'settings.kicker': 'Chat',

  'settings.title': 'Ajustes',

  'settings.closeAria': 'Cerrar los ajustes del chat',

  'settings.lede':
    'Trae tu propia clave. No se envía nada a fenixReader: las solicitudes van de esta página al proveedor que elijas.',

  'settings.hostedLede':
    'La IA está incluida en tu plan. No hay nada que configurar aquí.',

  'settings.hostedModel': 'Modelo: {provider} · {model}',

  'settings.hostedModelGeneric': 'El servidor elige el modelo.',

  'settings.hostedPrivacy':
    'Las preguntas pasan por el servidor de esta aplicación, que guarda la clave del proveedor. El proveedor recibe tu pregunta y los pasajes que cita; la clave nunca llega a este navegador.',

  'settings.provider': 'Proveedor',

  'settings.providerDocs': 'Documentación del proveedor ↗',

  'settings.apiKey': 'Clave de API',

  'settings.apiKeyOptional': 'Clave de API (opcional)',

  'settings.apiKeyFor': 'Clave de API de {provider}',

  'settings.optional': 'opcional',

  'settings.saved': 'Guardada',

  'settings.replace': 'Reemplazar',

  'settings.remove': 'Quitar',

  'settings.removeConfirm': '¿Quitar?',

  'settings.pasteKey': 'Pega {hint}',

  'settings.optionalApiKey': 'Clave de API opcional',

  'settings.pasteApiKey': 'Pega tu clave de API',

  'settings.saveKey': 'Guardar clave',

  'settings.keyPrivacy':
    'La clave se cifra en reposo con una clave de dispositivo no extraíble en este navegador. Eso la protege si se copia o roba el almacenamiento del dispositivo, pero no del código de esta página, de una extensión maliciosa ni de quien pueda usar este perfil del navegador. Usa una clave que puedas revocar y limita su gasto en el proveedor.',

  'settings.model': 'Modelo',

  'settings.modelId': 'id del modelo',

  'settings.refresh': 'Actualizar',

  'settings.loadingModels': 'Cargando…',

  'settings.refreshModels': 'Actualizar la lista de modelos',

  'settings.findingModels': 'Buscando modelos…',

  'settings.modelsFromProvider': '{count} modelos del proveedor.',

  'settings.cachedList': 'Lista en caché del {date}.',

  'settings.builtinList': 'Usando la lista integrada.',

  'settings.modelHint':
    'Escribe un id de modelo si falta. Los modelos de embeddings, generación de imágenes y voz están ocultos; este chat solo necesita generación de texto.',

  'settings.temperature': 'Temperatura',

  'settings.temperatureHint':
    'Más baja es más literal; más alta es más exploratoria. Anthropic está limitado a 1,0 en la petición.',

  'settings.studyMode': 'Modo de estudio',

  'settings.studyModeNote':
    'Los cuatro modos de estudio se activan con la recuperación de contexto del libro. El chat usa actualmente el mensaje Explicar y la conversación que ves.',

  'settings.showTimings': 'Mostrar tiempos de respuesta',

  'settings.showTimingsHint':
    'Muestra cuánto tardó cada respuesta del modelo y el total de la tarea. Desactivado por defecto; úsalo para comparar cambios del harness.',

  'settings.advanced': 'Avanzado',

  'settings.baseUrl': 'URL base',

  'settings.useDefault': 'Usar la predeterminada',

  'settings.baseUrlCustomNote':
    'Obligatoria para un servidor personalizado. Incluye el segmento de versión, p. ej. https://host/v1.',

  'settings.baseUrlOllamaNote':
    'Normalmente http://localhost:11434. Inicia Ollama con OLLAMA_ORIGINS=* (o el origen de esta aplicación) para que el navegador pueda llamarlo.',

  'settings.baseUrlOtherNote':
    'Cámbialo solo para una pasarela o un espejo compatible de la misma API.',

  'settings.testConnection': 'Probar conexión',

  'settings.testing': 'Probando…',

  'settings.testNote':
    'La prueba pide al proveedor su lista de modelos. Comprueba la clave, la ruta CORS y la URL base sin gastar una petición de chat.',

  'settings.proxyOn':
    'El modo proxy está activado: las respuestas de un endpoint personalizado pasan por la función /api/chat de esta app, así que una pasarela que bloquea al navegador sigue funcionando. La función reenvía tu clave en cada petición y no guarda nada.',

  'settings.proxyOff':
    'Un proveedor que bloquea las solicitudes del navegador (CORS) puede usar el proxy local opcional descrito en proxy/README.md. Está desactivado en la compilación predeterminada.',

  'settings.changesSave': 'Los cambios se guardan en este dispositivo.',

  'settings.done': 'Hecho',

  'settings.connectionTestFailed': 'La prueba de conexión falló.',

  'settings.couldNotSaveKey': 'No se pudo guardar la clave.',

  'settings.preferencesTitle': 'Preferencias',

  'settings.theme': 'Tema',

  'settings.themePaper': 'Papel',

  'settings.themeSepia': 'Sepia',

  'settings.themeNight': 'Noche',

  'settings.readingDefaults': 'Ajustes de lectura predeterminados',

  'settings.defaultsWithBook': 'El tipo, el tamaño y los márgenes van con el libro abierto.',

  'settings.openAppearance': 'Abrir apariencia',

  'settings.defaultsNoBook':
    'Abre un libro para cambiar el tipo, el tamaño y los márgenes de lectura. El tema de arriba se aplica en todas partes.',

  'settings.providerNoteAnthropic':
    'Las peticiones del navegador necesitan la cabecera dangerous-direct-browser-access, que esta aplicación envía por ti.',

  'settings.providerNoteGoogle':
    'Crea una clave en Google AI Studio. La clave se envía en la cabecera x-goog-api-key.',

  'settings.providerNoteDeepseek':
    'DeepSeek refleja el Origin del navegador, así que una petición directa pasa CORS.',

  'settings.providerNoteOpenrouter':
    'Los identificadores de modelo llevan el prefijo del proveedor, p. ej. anthropic/claude-3.5-sonnet.',

  'settings.providerNoteOllama':
    'Inicia Ollama con OLLAMA_ORIGINS configurado con el origen de esta aplicación (o * para desarrollo local), o el navegador bloqueará la petición.',

  'settings.providerNoteCustom':
    'Cualquier servidor compatible con OpenAI: vLLM, LM Studio, llama.cpp, pasarelas tipo Azure. Introduce la URL base incluyendo /v1.',

  'settings.providerCustomLabel': 'Personalizado (compatible con OpenAI)',

  'settings.providerOllamaLabel': 'Ollama (local)',
} as const;
