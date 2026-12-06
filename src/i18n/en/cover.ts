/**
 * English messages — `cover` surface.
 * Keys keep their `cover.` prefix; merged by `./index`.
 */
export const cover = {
  'cover.title': 'Cover studio',

  'cover.change': 'Change cover',

  'cover.sourceLabel': 'Image source',

  'cover.sourceUpload': 'Upload',

  'cover.sourceLink': 'Link',

  'cover.upload': 'Upload an image',

  'cover.link': 'Use an image link',

  'cover.online': 'Open Library',

  'cover.firstPage': 'PDF page',

  'cover.generate': 'Generate',

  'cover.chooseImage': 'Choose an image',

  'cover.dropImage': 'Drag an image here, or choose one from your device',

  'cover.acceptedTypes': 'JPEG, PNG, WebP, GIF or AVIF · up to 12 MB',

  'cover.urlLabel': 'Image address',

  'cover.urlPlaceholder': 'https://example.com/cover.jpg',

  'cover.load': 'Load image',

  'cover.loading': 'Loading image…',

  'cover.searchLabel': 'Search Open Library',

  'cover.search': 'Search',

  'cover.searching': 'Searching…',

  'cover.noResults': 'No covers found.',

  'cover.resultsCount': 'Search results: {count}',

  'cover.attribution': 'Covers from Open Library',

  'cover.useFirstPage': 'Use the first page of this PDF',

  'cover.generating': 'Generating…',

  'cover.shuffle': 'Shuffle style',

  'cover.preview': 'Preview',

  'cover.zoom': 'Zoom',

  'cover.rotate': 'Rotate',

  'cover.reset': 'Reset',

  'cover.brightness': 'Brightness',

  'cover.contrast': 'Contrast',

  'cover.saturation': 'Saturation',

  'cover.highlights': 'Highlights',

  'cover.shadows': 'Shadows',

  'cover.sharpen': 'Sharpen',

  'cover.vignette': 'Vignette',

  'cover.save': 'Save cover',

  'cover.saving': 'Saving…',

  'cover.saved': 'Cover saved.',

  'cover.noSource': 'Choose or link an image to see the preview.',

  'cover.imageInfo': '{width} × {height} px · {type}',

  'cover.replace': 'Replace image',

  'cover.close': 'Close',

  'cover.closeStudio': 'Close cover studio',

  'cover.warningLowRes':
    'This image is only {width} × {height} px; it may look soft at cover size.',

  'cover.warningWide': 'This image is very wide; its sides will be cropped to the 2:3 cover.',

  'cover.warningTall':
    'This image is very tall; its top and bottom will be cropped to the 2:3 cover.',

  'cover.errorUrlEmpty': 'Enter an image address.',

  'cover.errorUrlInvalid': 'That address is not a valid URL.',

  'cover.errorUrlScheme': 'Only http and https addresses are supported.',

  'cover.errorUrlCredentials': 'Addresses with a username or password are not allowed.',

  'cover.errorUrlInsecure': 'This page is secure, so the image must use https.',

  'cover.errorNetwork':
    'The image could not be downloaded. The site probably does not allow downloads from other pages (CORS). Save the image and upload it from your device instead.',

  'cover.errorStatus': 'The site answered with HTTP {status}.',

  'cover.errorTimeout': 'The download took too long. Try again.',

  'cover.errorNotImage': 'That file is not a supported image.',

  'cover.errorSvg': 'SVG images are not supported. Use JPEG, PNG, WebP, GIF or AVIF.',

  'cover.errorTooLarge': 'That image is too large. The limit is 12 MB.',

  'cover.errorPixels': 'That image has too many pixels. Try a smaller file.',

  'cover.errorDecode':
    'That image could not be read. It may be damaged or use an unsupported format.',

  'cover.errorCanvas': 'This browser could not prepare the cover preview.',

  'cover.errorPdf': 'The first page of this PDF could not be read.',

  'cover.errorLookup': 'The Open Library search failed. Try again.',

  'cover.errorEmptyLookup': 'Enter a title, author or ISBN to search.',

  'cover.errorSave': 'The cover could not be saved. Try again.',
} as const;

export type CoverMessageKey = keyof typeof cover;
