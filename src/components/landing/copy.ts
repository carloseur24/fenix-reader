/**
 * Landing-page copy, English and Spanish.
 *
 * The landing owns its own language: `/` is English and `/es/` is Spanish,
 * decided by the URL and independent from the app's `ui:locale` picker. This
 * module is therefore imported by the Astro pages and their islands only; it
 * never writes to `src/i18n/` and never touches the app's dictionaries.
 *
 * Prices, plan ids, intervals and limits do **not** live here. They come from
 * `src/lib/plans/catalog.ts`; this file only supplies the words around them.
 */
import type { PlanFeatureId, PlanTaglineKey } from '../../lib/plans/catalog';
import type { LandingBeatId } from './beats';

export type LandingLocale = 'en' | 'es';

export type FeatureStoryId =
  | 'translate'
  | 'notes'
  | 'listen'
  | 'compare'
  | 'ask'
  | 'private';

export type FeatureDemoCopy =
  | {
      kind: 'translate';
      pageKicker: string;
      source: string;
      translated: string;
      tag: string;
      meta: string;
    }
  | {
      kind: 'notes';
      kicker: string;
      quote: string;
      note: string;
      groups: readonly string[];
      vocabWord: string;
      vocabPos: string;
      vocabMeaning: string;
      vocabTag: string;
    }
  | {
      kind: 'listen';
      status: string;
      rate: string;
      words: readonly string[];
    }
  | {
      kind: 'compare';
      kicker: string;
      /** The compare toolbar's linked-movement state. */
      status: string;
      books: readonly { title: string; note: string; chapter: string }[];
    }
  | {
      kind: 'ask';
      question: string;
      answer: string;
      citations: readonly string[];
    }
  | {
      kind: 'private';
      device: string;
      rows: readonly string[];
      cloud: string;
    };

export interface FeatureStoryCopy {
  id: FeatureStoryId;
  eyebrow: string;
  title: string;
  body: string;
  points: readonly string[];
  /** Describes the miniature for assistive technology. */
  demoLabel: string;
  demo: FeatureDemoCopy;
}

export interface HeroDemoCopy {
  sectionLabel: string;
  badge: string;
  source: string;
  stageLabel: string;
  stageHint: string;
  progressLabel: string;
  readyText: string;
  /** Short state for the reduced-motion progressbar. */
  staticState: string;
  staticCaption: string;
  play: string;
  playAria: string;
  pause: string;
  pauseAria: string;
  resume: string;
  resumeAria: string;
  replay: string;
  replayTitle: string;
  /** Per-beat captions, keyed by the stable beat id. */
  captions: Record<LandingBeatId, string>;
  /** Template for the progressbar's `aria-valuetext`. */
  beatOf: string;
  shelf: {
    count: string;
    continueKicker: string;
    continueSub: string;
    open: string;
  };
  reader: {
    chapterFour: string;
    chapterFive: string;
  };
  annotations: readonly [string, string, string, string];
  panel: {
    translation: string;
    sample: string;
    noModel: string;
    copy: string;
    saveNote: string;
    openAsk: string;
    note: string;
    bookmark: string;
    ask: string;
    translate: string;
    define: string;
  };
  listen: {
    kicker: string;
    title: string;
    status: string;
  };
  note: {
    saved: string;
    meta: string;
  };
}

export interface HeroCopy {
  eyebrow: string;
  title: string;
  lede: string;
  primaryCta: string;
  secondaryCta: string;
  demo: HeroDemoCopy;
}

export interface PlansCopy {
  eyebrow: string;
  title: string;
  lede: string;
  toggleLabel: string;
  monthly: string;
  annual: string;
  billingNoteMonthly: string;
  billingNoteAnnual: string;
  popular: string;
  freePrice: string;
  forever: string;
  perMonth: string;
  perYear: string;
  /** `{price}` is the monthly equivalent of the annual price. */
  annualEquivalent: string;
  twoMonthsFree: string;
  ctaFree: string;
  /** `{plan}` is the plan's proper name. */
  ctaPaid: string;
  taxesNote: string;
  cancelNote: string;
  paymentNoteTitle: string;
  paymentNoteBody: string;
  /** `{limit}` is formatted with the page's locale. */
  limitChat: string;
  limitQuick: string;
  limitTranslationOne: string;
  limitTranslationMany: string;
  taglines: Record<PlanTaglineKey, string>;
  featureLabels: Record<PlanFeatureId, string>;
}

export interface FaqItemCopy {
  question: string;
  answer: string;
}

export interface FaqCopy {
  eyebrow: string;
  title: string;
  items: readonly FaqItemCopy[];
}

export interface FooterCopy {
  tagline: string;
  productHeading: string;
  library: string;
  features: string;
  plans: string;
  legalHeading: string;
  privacy: string;
  terms: string;
  support: string;
  languageHeading: string;
  english: string;
  spanish: string;
  note: string;
}

export interface LandingCopy {
  locale: LandingLocale;
  htmlLang: LandingLocale;
  /** The link that offers the *other* language. */
  switch: { label: string; lang: LandingLocale; href: string };
  chrome: { skip: string; home: string };
  routes: { home: string; library: string };
  meta: {
    title: string;
    description: string;
    ogImageAlt: string;
    ogLocale: string;
    ogLocaleAlternate: string;
  };
  hero: HeroCopy;
  featuresIntro: { eyebrow: string; lede: string };
  features: readonly FeatureStoryCopy[];
  plans: PlansCopy;
  faq: FaqCopy;
  footer: FooterCopy;
}

const en: LandingCopy = {
  locale: 'en',
  htmlLang: 'en',
  switch: { label: 'Español', lang: 'es', href: '/es/' },
  chrome: { skip: 'Skip to content', home: 'fenixReader home' },
  routes: { home: '/', library: '/library' },
  meta: {
    title: 'fenixReader — Read deeper, stay on the page',
    description:
      'An offline-first EPUB and PDF reader with in-place translation, word-captioned listening, notes and book comparison. Start free.',
    ogImageAlt: 'fenixReader wordmark on paper: read deeper, stay on the page.',
    ogLocale: 'en_US',
    ogLocaleAlternate: 'es_ES',
  },
  hero: {
    eyebrow: 'The reading room',
    title: 'Read deeper, stay on the page.',
    lede:
      'Translate a sentence, hear it read, and keep the note — without leaving the book. Your EPUB and PDF library stays on your device.',
    primaryCta: 'Start reading',
    secondaryCta: 'See plans',
    demo: {
      sectionLabel: 'Interactive demo',
      badge: 'Interactive demo',
      source: 'Scripted · public-domain sample',
      stageLabel: 'Interactive preview of the fenixReader app',
      stageHint:
        'Keyboard focus on the demo screen pauses it. Use the pause and replay controls below to move through the script.',
      progressLabel: 'Demo progress',
      readyText: 'Ready to play',
      staticState: 'Static preview',
      staticCaption:
        'A still frame: select, translate, listen, save. Play to watch it move.',
      play: 'Play demo',
      playAria: 'Play the demo',
      pause: 'Pause demo',
      pauseAria: 'Pause the demo',
      resume: 'Resume demo',
      resumeAria: 'Resume the demo',
      replay: 'Replay the demo from the start',
      replayTitle: 'Replay demo',
      captions: {
        shelf: 'Your shelf — one tap from the page.',
        open: 'Open Frankenstein where you left off.',
        turn: 'Turn the page.',
        select: 'Select a sentence.',
        actions: 'Pick an action, right where you are reading.',
        translate: 'Translate it in place.',
        listen: 'Listen with word captions.',
        note: 'Save the note to the book.',
        reset: 'Back to the shelf. The tour loops.',
      },
      beatOf: 'Beat {index} of {count}: {caption}',
      shelf: {
        count: '4 books',
        continueKicker: 'Continue reading',
        continueSub: 'Mary Shelley · Chapter 4',
        open: 'Open book',
      },
      reader: {
        chapterFour: 'Chapter 4',
        chapterFive: 'Chapter 5',
      },
      annotations: ['Select', 'Translate', 'Listen', 'Save'],
      panel: {
        translation: 'Translation',
        sample: 'Sample',
        noModel: 'No model call',
        copy: 'Copy',
        saveNote: 'Save as note',
        openAsk: 'Open in Ask',
        note: 'Note',
        bookmark: 'Bookmark',
        ask: 'Ask',
        translate: 'Translate',
        define: 'Define',
      },
      listen: {
        kicker: 'Listen',
        title: 'Frankenstein · Chapter 5',
        status: 'Word captions',
      },
      note: {
        saved: 'Saved to notes',
        meta: 'Frankenstein · Chapter 5',
      },
    },
  },
  featuresIntro: {
    eyebrow: 'What the page does',
    lede:
      'Six small tools, one reading surface. Each one works from the sentence in front of you instead of sending you to another tab.',
  },
  features: [
    {
      id: 'translate',
      eyebrow: '01 · In-place translation',
      title: 'Translate the sentence, not the page.',
      body:
        'Select a sentence and the translation opens beneath it, with the original still in view. Change language pairs without losing your place.',
      points: [
        'The source sentence stays visible',
        'A daily sample on Brasa; the full studio on paid plans',
      ],
      demoLabel:
        'Illustration: a book sentence translated directly beneath the text.',
      demo: {
        kind: 'translate',
        pageKicker: 'CHAPTER V',
        source: 'It was on a dreary night of November…',
        translated:
          'Fue en una lúgubre noche de noviembre cuando contemplé el resultado de mis fatigas.',
        tag: 'TRANSLATE',
        meta: 'Sample · no model call',
      },
    },
    {
      id: 'notes',
      eyebrow: '02 · Notes and vocabulary',
      title: 'Notes that stay with the book.',
      body:
        'Save a quote with your own comment, file it in a group, and keep vocabulary beside the chapter. Everything lives on this device.',
      points: [
        'Groups for themes, characters and arguments',
        'Every word keeps the sentence where you found it',
      ],
      demoLabel: 'Illustration: a note with groups and a vocabulary entry.',
      demo: {
        kind: 'notes',
        kicker: 'NOTE · CHAPTER 5',
        quote: '“It was on a dreary night of November…”',
        note: 'The creature wakes into a world that already fears him.',
        groups: ['Thesis', 'Characters', '+ Group'],
        vocabWord: 'sublime',
        vocabPos: 'adjective',
        vocabMeaning: 'of lofty excellence',
        vocabTag: 'Vocabulary',
      },
    },
    {
      id: 'listen',
      eyebrow: '03 · Listen',
      title: 'Hear the page, follow the words.',
      body:
        'Listen reads the current sentence and lights each word as it is spoken. Change the rate without leaving the page.',
      points: [
        'Words highlight in time with the voice',
        "Runs on your browser's speech engine",
      ],
      demoLabel:
        'Illustration: a sentence read aloud with the current word highlighted.',
      demo: {
        kind: 'listen',
        status: 'WORD CAPTIONS',
        rate: '1×',
        words: ['It', 'was', 'on', 'a', 'dreary', 'night', 'of', 'November.'],
      },
    },
    {
      id: 'compare',
      eyebrow: '04 · Compare',
      title: 'Two passages, side by side.',
      body:
        'Open two or three books in the compare view, keep the panes linked to the same position, or move each one independently. The set lives in the URL, so a reload keeps the same books.',
      points: [
        'Two or three books at once',
        'Linked movement keeps every pane in step',
      ],
      demoLabel:
        'Illustration: three books open in columns with linked movement.',
      demo: {
        kind: 'compare',
        kicker: 'COMPARE · 3 BOOKS',
        status: 'LINKED MOVEMENT · ON',
        books: [
          { title: 'Frankenstein', note: 'Creation without care', chapter: 'Ch. 4' },
          { title: 'The Time Machine', note: 'Progress without a plan', chapter: 'Ch. 3' },
          { title: 'The Yellow Wallpaper', note: 'A room as a mind', chapter: 'Ch. 1' },
        ],
      },
    },
    {
      id: 'ask',
      eyebrow: '05 · Ask',
      title: 'Ask the book in under five seconds.',
      body:
        'Ask a question and get an answer with the cited chapter, ready to open. The open book is the context.',
      points: [
        'Every answer links back to a chapter',
        'A daily allowance on every plan — or bring your own key',
      ],
      demoLabel:
        'Illustration: a question about the book and an answer citing chapters.',
      demo: {
        kind: 'ask',
        question: 'Where does the creature learn to speak?',
        answer:
          'He watches the De Lacey family through a gap in the wall and copies their words.',
        citations: ['Frankenstein · Ch. 12', 'Ch. 13'],
      },
    },
    {
      id: 'private',
      eyebrow: '06 · Privacy',
      title: 'Your library stays on your device.',
      body:
        "Books, notes and highlights live in this browser's storage. No account wall, no library upload, and the reader keeps working offline once the page is loaded.",
      points: [
        'No account needed to read',
        'API keys are encrypted on the device',
      ],
      demoLabel:
        'Illustration: a reader with its library stored locally and no cloud upload.',
      demo: {
        kind: 'private',
        device: 'fenixReader',
        rows: [
          'Stored in this browser',
          'No account to read',
          'Keys encrypted on device',
        ],
        cloud: 'No library upload',
      },
    },
  ],
  plans: {
    eyebrow: 'Plans',
    title: 'Read free. Go further when you need it.',
    lede:
      'Brasa is the reader, free forever. Llama and Fénix add the full translation studio and a larger daily AI allowance. Payment is manual; access starts after approval.',
    toggleLabel: 'Billing period',
    monthly: 'Monthly',
    annual: 'Annual',
    billingNoteMonthly:
      'Llama is $15 for one month. A renewal is a new manual payment.',
    billingNoteAnnual:
      'Fénix is $150 for one year and includes two months free. A renewal is a new manual payment.',
    popular: 'Most popular',
    freePrice: 'Free',
    forever: 'forever',
    perMonth: '/ month',
    perYear: '/ year',
    annualEquivalent: '{price} / month · one yearly payment',
    twoMonthsFree: 'Two months free',
    ctaFree: 'Start free',
    ctaPaid: 'Choose {plan}',
    taxesNote: 'Taxes, receipts and refunds are handled through support.',
    cancelNote: 'There is no automatic charge or auto-renewal.',
    paymentNoteTitle: 'Manual payment',
    paymentNoteBody:
      'Pay by Tropipay, Binance Pay, Zinli, PayPal or Zelle, then send the receipt. We review it and open access after approval; nothing charges you automatically.',
    limitChat: 'Ask · {limit} hosted questions a day',
    limitQuick: 'Hosted quick actions · {limit} a day',
    limitTranslationOne: 'Hosted translation · {limit} sample chapter a day',
    limitTranslationMany: 'Hosted translation · {limit} chapters a day, fair use',
    taglines: {
      free: 'Read, annotate and listen on this device.',
      monthly: 'The studio and a larger daily allowance.',
      annual: 'The same Pro features, paid once a year.',
    },
    featureLabels: {
      library: 'EPUB and PDF library, offline',
      notes: 'Notes, groups and vocabulary',
      listen: 'Listen with word captions',
      compare: 'Compare 2–3 books',
      ask: 'Ask with chapter citations',
      translateSample: 'Translate while reading',
      translateStudio: 'Full translation studio',
      byok: 'Bring your own API key',
    },
  },
  faq: {
    eyebrow: 'FAQ',
    title: 'Before you choose a plan.',
    items: [
      {
        question: 'What happens to my books?',
        answer:
          'They stay in this browser’s storage on this device. Creating an account, changing plans or cancelling never removes them; only you delete a book from the library.',
      },
      {
        question: 'Do I need an account to read?',
        answer:
          'No. Reading, notes, bookmarks and highlights work without an account. An account is for the hosted Ask allowance, billing and plan changes.',
      },
      {
        question: 'How are translations billed?',
        answer:
          'Hosted translations use the daily chapter allowance shown on each plan card. With your own API key, your provider bills you directly.',
      },
      {
        question: 'Can I use my own API key?',
        answer:
          'Yes. Connect OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter or a local Ollama server. The key is encrypted on this device and requests go to the provider you chose.',
      },
    ],
  },
  footer: {
    tagline: 'An offline-first reader for the books you already own.',
    productHeading: 'Read',
    library: 'Open the library',
    features: 'What it does',
    plans: 'Plans',
    legalHeading: 'Legal',
    privacy: 'Privacy',
    terms: 'Terms',
    support: 'Support',
    languageHeading: 'Language',
    english: 'English',
    spanish: 'Español',
    note: '© 2026 fenixReader · Fenixsoft VE',
  },
};

const es: LandingCopy = {
  locale: 'es',
  htmlLang: 'es',
  switch: { label: 'English', lang: 'en', href: '/' },
  chrome: { skip: 'Saltar al contenido', home: 'Inicio de fenixReader' },
  routes: { home: '/es/', library: '/library' },
  meta: {
    title: 'fenixReader — Lee más profundo, sin salir de la página',
    description:
      'Un lector EPUB y PDF offline con traducción en contexto, escucha con palabras resaltadas, notas y comparación de libros. Empieza gratis.',
    ogImageAlt:
      'Logotipo de fenixReader sobre papel: lee más profundo, sin salir de la página.',
    ogLocale: 'es_ES',
    ogLocaleAlternate: 'en_US',
  },
  hero: {
    eyebrow: 'La sala de lectura',
    title: 'Lee más profundo, sin salir de la página.',
    lede:
      'Traduce una frase, escúchala y guarda la nota sin abandonar el libro. Tu biblioteca de EPUB y PDF se queda en tu dispositivo.',
    primaryCta: 'Empezar a leer',
    secondaryCta: 'Ver planes',
    demo: {
      sectionLabel: 'Demo interactiva',
      badge: 'Demo interactiva',
      source: 'Guion · texto de dominio público',
      stageLabel: 'Vista previa interactiva de la app fenixReader',
      stageHint:
        'El foco de teclado sobre la demo la pausa. Usa los controles de pausa y repetición para recorrer el guion.',
      progressLabel: 'Progreso de la demo',
      readyText: 'Lista para reproducir',
      staticState: 'Vista previa estática',
      staticCaption:
        'Un fotograma: selecciona, traduce, escucha, guarda. Pulsa reproducir para verlo en movimiento.',
      play: 'Reproducir demo',
      playAria: 'Reproducir la demo',
      pause: 'Pausar demo',
      pauseAria: 'Pausar la demo',
      resume: 'Reanudar demo',
      resumeAria: 'Reanudar la demo',
      replay: 'Repetir la demo desde el principio',
      replayTitle: 'Repetir demo',
      captions: {
        shelf: 'Tu biblioteca: a un toque de la página.',
        open: 'Abre Frankenstein donde lo dejaste.',
        turn: 'Pasa la página.',
        select: 'Selecciona una frase.',
        actions: 'Elige una acción sin salir de la lectura.',
        translate: 'Traduce en el mismo lugar.',
        listen: 'Escucha con las palabras resaltadas.',
        note: 'Guarda la nota en el libro.',
        reset: 'De vuelta a la biblioteca. El recorrido se repite.',
      },
      beatOf: 'Paso {index} de {count}: {caption}',
      shelf: {
        count: '4 libros',
        continueKicker: 'Seguir leyendo',
        continueSub: 'Mary Shelley · Capítulo 4',
        open: 'Abrir libro',
      },
      reader: {
        chapterFour: 'Capítulo 4',
        chapterFive: 'Capítulo 5',
      },
      annotations: ['Seleccionar', 'Traducir', 'Escuchar', 'Guardar'],
      panel: {
        translation: 'Traducción',
        sample: 'Muestra',
        noModel: 'Sin llamada al modelo',
        copy: 'Copiar',
        saveNote: 'Guardar como nota',
        openAsk: 'Abrir en Preguntar',
        note: 'Nota',
        bookmark: 'Marcador',
        ask: 'Preguntar',
        translate: 'Traducir',
        define: 'Definir',
      },
      listen: {
        kicker: 'Escuchar',
        title: 'Frankenstein · Capítulo 5',
        status: 'Palabras resaltadas',
      },
      note: {
        saved: 'Guardada en notas',
        meta: 'Frankenstein · Capítulo 5',
      },
    },
  },
  featuresIntro: {
    eyebrow: 'Lo que hace la página',
    lede:
      'Seis herramientas pequeñas sobre una sola superficie de lectura. Cada una trabaja desde la frase que tienes delante, sin abrir otra pestaña.',
  },
  features: [
    {
      id: 'translate',
      eyebrow: '01 · Traducción en contexto',
      title: 'Traduce la frase, no la página.',
      body:
        'Selecciona una frase y la traducción se abre debajo, con el original a la vista. Cambia de idioma sin perder el punto de lectura.',
      points: [
        'La frase original sigue visible',
        'Muestra diaria en Brasa; estudio completo en los planes de pago',
      ],
      demoLabel:
        'Ilustración: una frase del libro traducida justo debajo del texto.',
      demo: {
        kind: 'translate',
        pageKicker: 'CAPÍTULO V',
        source: 'It was on a dreary night of November…',
        translated:
          'Fue en una lúgubre noche de noviembre cuando contemplé el resultado de mis fatigas.',
        tag: 'TRADUCIR',
        meta: 'Muestra · sin llamada al modelo',
      },
    },
    {
      id: 'notes',
      eyebrow: '02 · Notas y vocabulario',
      title: 'Las notas se quedan con el libro.',
      body:
        'Guarda una cita con tu comentario, archívala en un grupo y mantén el vocabulario al lado del capítulo. Todo vive en este dispositivo.',
      points: [
        'Grupos para temas, personajes y argumentos',
        'Cada palabra guarda la frase donde la encontraste',
      ],
      demoLabel:
        'Ilustración: una nota con grupos y una ficha de vocabulario.',
      demo: {
        kind: 'notes',
        kicker: 'NOTA · CAPÍTULO 5',
        quote: '“It was on a dreary night of November…”',
        note: 'La criatura despierta en un mundo que ya le teme.',
        groups: ['Tesis', 'Personajes', '+ Grupo'],
        vocabWord: 'sublime',
        vocabPos: 'adjetivo',
        vocabMeaning: 'de excelencia elevada',
        vocabTag: 'Vocabulario',
      },
    },
    {
      id: 'listen',
      eyebrow: '03 · Escuchar',
      title: 'Oye la página y sigue las palabras.',
      body:
        'Escuchar lee la frase actual y va iluminando cada palabra mientras suena. Ajusta la velocidad sin salir de la página.',
      points: [
        'Las palabras se resaltan al ritmo de la voz',
        'Usa el motor de voz de tu navegador',
      ],
      demoLabel:
        'Ilustración: una frase leída con la palabra actual resaltada.',
      demo: {
        kind: 'listen',
        status: 'PALABRAS RESALTADAS',
        rate: '1×',
        words: ['It', 'was', 'on', 'a', 'dreary', 'night', 'of', 'November.'],
      },
    },
    {
      id: 'compare',
      eyebrow: '04 · Comparar',
      title: 'Dos pasajes, uno al lado del otro.',
      body:
        'Abre dos o tres libros en la vista de comparación, mantén los paneles enlazados en la misma posición o mueve cada uno por separado. El conjunto vive en la URL, así que recargar conserva los mismos libros.',
      points: [
        'Dos o tres libros a la vez',
        'El movimiento enlazado mantiene los paneles sincronizados',
      ],
      demoLabel:
        'Ilustración: tres libros abiertos en columnas con movimiento enlazado.',
      demo: {
        kind: 'compare',
        kicker: 'COMPARAR · 3 LIBROS',
        status: 'MOVIMIENTO ENLAZADO · ACTIVO',
        books: [
          { title: 'Frankenstein', note: 'Crear sin cuidar', chapter: 'Cap. 4' },
          { title: 'The Time Machine', note: 'Progreso sin plan', chapter: 'Cap. 3' },
          { title: 'The Yellow Wallpaper', note: 'Una habitación como mente', chapter: 'Cap. 1' },
        ],
      },
    },
    {
      id: 'ask',
      eyebrow: '05 · Preguntar',
      title: 'Pregunta al libro en menos de cinco segundos.',
      body:
        'Haz una pregunta y recibe una respuesta con el capítulo citado, listo para abrir. El libro abierto es el contexto.',
      points: [
        'Cada respuesta enlaza a un capítulo',
        'Cuota diaria en todos los planes, o usa tu propia clave',
      ],
      demoLabel:
        'Ilustración: una pregunta sobre el libro y una respuesta con capítulos citados.',
      demo: {
        kind: 'ask',
        question: '¿Dónde aprende a hablar la criatura?',
        answer:
          'Observa a la familia De Lacey por una grieta en la pared y copia sus palabras.',
        citations: ['Frankenstein · Cap. 12', 'Cap. 13'],
      },
    },
    {
      id: 'private',
      eyebrow: '06 · Privacidad',
      title: 'Tu biblioteca se queda en tu dispositivo.',
      body:
        'Los libros, las notas y los subrayados viven en el almacenamiento de este navegador. Sin registro obligatorio, sin subir la biblioteca y con lectura offline una vez cargada la página.',
      points: [
        'No hace falta una cuenta para leer',
        'Las claves de API se cifran en el dispositivo',
      ],
      demoLabel:
        'Ilustración: un lector con la biblioteca guardada en el dispositivo y sin subida a la nube.',
      demo: {
        kind: 'private',
        device: 'fenixReader',
        rows: [
          'Guardado en este navegador',
          'Sin cuenta para leer',
          'Claves cifradas en el dispositivo',
        ],
        cloud: 'Sin subir la biblioteca',
      },
    },
  ],
  plans: {
    eyebrow: 'Planes',
    title: 'Lee gratis. Avanza cuando lo necesites.',
    lede:
      'Brasa es el lector, gratis para siempre. Llama y Fénix añaden el estudio de traducción completo y una cuota diaria de IA más amplia. El pago es manual; el acceso empieza tras la aprobación.',
    toggleLabel: 'Periodo de facturación',
    monthly: 'Mensual',
    annual: 'Anual',
    billingNoteMonthly:
      'Llama cuesta $15 por un mes. La renovación es un nuevo pago manual.',
    billingNoteAnnual:
      'Fénix cuesta $150 por un año e incluye dos meses gratis. La renovación es un nuevo pago manual.',
    popular: 'Más popular',
    freePrice: 'Gratis',
    forever: 'para siempre',
    perMonth: '/ mes',
    perYear: '/ año',
    annualEquivalent: '{price} / mes · un pago al año',
    twoMonthsFree: 'Dos meses gratis',
    ctaFree: 'Empezar gratis',
    ctaPaid: 'Elegir {plan}',
    taxesNote: 'Los impuestos, los recibos y los reembolsos se gestionan con soporte.',
    cancelNote: 'No hay cobro automático ni renovación automática.',
    paymentNoteTitle: 'Pago manual',
    paymentNoteBody:
      'Paga con Tropipay, Binance Pay, Zinli, PayPal o Zelle y envía el comprobante. Lo revisamos y abrimos el acceso tras la aprobación; nada se cobra automáticamente.',
    limitChat: 'Preguntar · {limit} preguntas alojadas al día',
    limitQuick: 'Acciones rápidas alojadas · {limit} al día',
    limitTranslationOne: 'Traducción alojada · {limit} capítulo de muestra al día',
    limitTranslationMany:
      'Traducción alojada · {limit} capítulos al día, uso razonable',
    taglines: {
      free: 'Lee, anota y escucha en este dispositivo.',
      monthly: 'El estudio y una cuota diaria más amplia.',
      annual: 'Las mismas funciones Pro, pagadas una vez al año.',
    },
    featureLabels: {
      library: 'Biblioteca EPUB y PDF, offline',
      notes: 'Notas, grupos y vocabulario',
      listen: 'Escucha con palabras resaltadas',
      compare: 'Compara 2–3 libros',
      ask: 'Pregunta con capítulos citados',
      translateSample: 'Traduce mientras lees',
      translateStudio: 'Estudio de traducción completo',
      byok: 'Usa tu propia clave de API',
    },
  },
  faq: {
    eyebrow: 'Preguntas',
    title: 'Antes de elegir un plan.',
    items: [
      {
        question: '¿Qué pasa con mis libros?',
        answer:
          'Se quedan en el almacenamiento de este navegador, en este dispositivo. Crear una cuenta, cambiar de plan o cancelar nunca los borra; solo tú eliminas un libro desde la biblioteca.',
      },
      {
        question: '¿Necesito una cuenta para leer?',
        answer:
          'No. La lectura, las notas, los marcadores y los subrayados funcionan sin cuenta. La cuenta sirve para la cuota de Preguntar alojada, la facturación y los cambios de plan.',
      },
      {
        question: '¿Cómo se facturan las traducciones?',
        answer:
          'Las traducciones alojadas usan la cuota diaria de capítulos que aparece en cada tarjeta. Con tu propia clave de API, tu proveedor te factura directamente.',
      },
      {
        question: '¿Puedo usar mi propia clave de API?',
        answer:
          'Sí. Conecta OpenAI, Anthropic, Google Gemini, DeepSeek, OpenRouter o un servidor local de Ollama. La clave se cifra en este dispositivo y las peticiones van al proveedor que elijas.',
      },
    ],
  },
  footer: {
    tagline: 'Un lector offline para los libros que ya tienes.',
    productHeading: 'Leer',
    library: 'Abrir la biblioteca',
    features: 'Qué hace',
    plans: 'Planes',
    legalHeading: 'Legal',
    privacy: 'Privacidad',
    terms: 'Términos',
    support: 'Soporte',
    languageHeading: 'Idioma',
    english: 'English',
    spanish: 'Español',
    note: '© 2026 fenixReader · Fenixsoft VE',
  },
};

export const LANDING_COPY: Record<LandingLocale, LandingCopy> = { en, es };

export function landingCopy(locale: LandingLocale): LandingCopy {
  return LANDING_COPY[locale];
}

/** Replace `{name}` placeholders without a template engine or functions. */
export function fillCopy(
  template: string,
  values: Record<string, string>,
): string {
  return template.replace(/\{([a-zA-Z]+)\}/g, (match, key: string) =>
    Object.prototype.hasOwnProperty.call(values, key) ? values[key] : match,
  );
}
