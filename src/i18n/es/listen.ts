/**
 * Spanish messages — `listen` surface.
 * Keys keep their `listen.` prefix; merged by `./index`.
 *
 * Escuchar es la vista de TTS; la barra de música usa las claves `listen.*`
 * de música de abajo. Ya no comparten un control del rail.
 */
export const listen = {
  'listen.title': 'Escuchar',

  'listen.sectionLabel': 'Escuchar este capítulo',

  'listen.hint':
    'Tu navegador lee este capítulo en voz alta. Algunas voces están en la nube, así que un pasaje puede enviarse al proveedor de voz.',

  'listen.noSpeechSupport':
    'Este navegador no tiene síntesis de voz. Prueba Chrome, Edge, Safari o Firefox.',

  'listen.openEpub':
    'Escuchar funciona con libros EPUB. Abre uno para oír sus capítulos en voz alta.',

  'listen.loadError':
    'No se pudo leer este capítulo. Abre el capítulo en el lector e inténtalo de nuevo.',

  'listen.emptyChapter':
    'Este capítulo aún no tiene texto extraíble. Si el libro todavía se está abriendo, inténtalo de nuevo.',

  'listen.readingChapter': 'Leyendo el capítulo…',

  'listen.chapterFallback': 'Capítulo actual',

  'listen.ready': 'Listo para leer este capítulo.',

  'listen.play': 'Reproducir',

  'listen.pause': 'Pausar',

  'listen.resume': 'Reanudar',

  'listen.readAgain': 'Volver a leer',

  'listen.playChapterAria': '{action} el capítulo',

  'listen.captionLabel': 'Lectura en voz alta',

  'listen.captionAria': 'La voz sigue esta frase: {sentence}',

  'listen.captionPause': 'Pausar la lectura',

  'listen.captionResume': 'Reanudar la lectura',

  'listen.captionStop': 'Detener la lectura',

  'listen.readFromHere': 'Leer desde aquí',

  'listen.nothingQueued': 'Nada en cola',

  'listen.sentencesReady': '{count} {sentences} listas',

  'listen.sentencesReadyOne': '{count} frase lista',

  'listen.sentenceSingular': 'frase',

  'listen.sentencePlural': 'frases',

  'listen.finished': 'Terminado',

  'listen.finishedSentences': 'Terminado · {count} {sentences}',

  'listen.finishedSentencesOne': 'Terminado · {count} frase',

  'listen.sentenceOf': 'Frase {sentence} de {count}',

  'listen.progressAria': 'Posición de escucha del capítulo',

  'listen.voice': 'Voz',

  'listen.browserDefault': 'Voz predeterminada del navegador',

  'listen.noVoices':
    'Aún no aparece ninguna voz. El navegador usará la predeterminada; si sigue en silencio, instala una voz del sistema.',

  'listen.speed': 'Velocidad',

  'listen.readingAloud': 'Leyendo en voz alta',

  'listen.paused': 'En pausa',

  'listen.playerLabel': 'Música de fondo',

  'listen.playMusic': 'Reproducir música',

  'listen.pauseMusic': 'Pausar música',

  'listen.nextTrack': 'Siguiente pista',

  'listen.previousTrack': 'Pista anterior',

  'listen.backgroundMusic': 'Música de fondo',

  'listen.volume': 'Volumen de la música',

  'listen.volumeLocked': 'El volumen se controla con los botones físicos en iOS.',

  'listen.volumeDucked':
    'La música baja mientras se lee un capítulo en voz alta o se escribe una pregunta.',

  'listen.playlistFailed': 'No se pudo reproducir la lista.',

  'listen.playbackFailed':
    'No se pudo reproducir. Comprueba que el archivo exista y que el formato sea compatible.',

  'listen.trackLoadFailed':
    'No se pudo cargar la pista. Comprueba las rutas en public/music/tracks.json.',

  'listen.noPlayableTracks':
    'No hay pistas reproducibles. Comprueba que cada src de public/music/tracks.json apunte a un archivo real.',

  'listen.noPlayableTracksLeft':
    'No quedan pistas reproducibles. Comprueba los archivos en public/music/.',

  'listen.skippedTrack': 'Se omitió «{title}»: el archivo falta o no se puede leer.',

  'listen.thisTrack': 'Esta pista',

  'listen.dismissMessage': 'Descartar el mensaje',

  'listen.needsTap':
    'Tu navegador necesita un toque antes de iniciar el audio. Pulsa reproducir una vez.',

  'listen.loadingMusic': 'Cargando música…',

  'listen.emptyNone':
    'Todavía no hay música. Añade pistas en public/music/tracks.json para activar la lista de fondo.',

  'listen.emptyMissing':
    'La música de fondo está desactivada: no se encontró public/music/tracks.json.',

  'listen.emptyInvalid':
    'La música de fondo está desactivada: public/music/tracks.json no se puede leer. Revisa el formato JSON.',

  'listen.retry': 'Reintentar',
} as const;
