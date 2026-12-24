/**
 * English messages — `listen` surface.
 * Keys keep their `listen.` prefix; merged by `./index`.
 *
 * Listen is the TTS study view; the music bar reads the `listen.*` music keys
 * below. There is no shared rail control any more.
 */
export const listen = {
  'listen.title': 'Listen',

  'listen.sectionLabel': 'Listen to this chapter',

  'listen.hint':
    'Your browser reads this chapter aloud. Some voices are cloud-based, so a passage may be sent to the voice provider.',

  'listen.noSpeechSupport':
    'This browser has no speech synthesis. Try Chrome, Edge, Safari or Firefox.',

  'listen.openEpub':
    'Listen works with EPUB books. Open one to hear its chapters read aloud.',

  'listen.loadError':
    'Could not read this chapter. Open the chapter in the reader, then try again.',

  'listen.emptyChapter':
    'This chapter has no extractable text yet. If the book is still opening, try again.',

  'listen.readingChapter': 'Reading the chapter…',

  'listen.chapterFallback': 'Current chapter',

  'listen.ready': 'Ready to read this chapter.',

  'listen.play': 'Play',

  'listen.pause': 'Pause',

  'listen.resume': 'Resume',

  'listen.readAgain': 'Read again',

  'listen.playChapterAria': '{action} the chapter',

  'listen.captionLabel': 'Reading aloud',

  'listen.captionAria': 'Voice follows this sentence: {sentence}',

  'listen.captionPause': 'Pause reading',

  'listen.captionResume': 'Resume reading',

  'listen.captionStop': 'Stop reading',

  'listen.readFromHere': 'Read from here',

  'listen.nothingQueued': 'Nothing queued',

  'listen.sentencesReady': '{count} {sentences} ready',

  'listen.sentencesReadyOne': '{count} sentence ready',

  'listen.sentenceSingular': 'sentence',

  'listen.sentencePlural': 'sentences',

  'listen.finished': 'Finished',

  'listen.finishedSentences': 'Finished · {count} {sentences}',

  'listen.finishedSentencesOne': 'Finished · {count} sentence',

  'listen.sentenceOf': 'Sentence {sentence} of {count}',

  'listen.progressAria': 'Chapter listening position',

  'listen.voice': 'Voice',

  'listen.browserDefault': 'Browser default',

  'listen.noVoices':
    'No voices are listed yet. The browser will use its default; if it stays silent, install a system voice.',

  'listen.speed': 'Speed',

  'listen.readingAloud': 'Reading aloud',

  'listen.paused': 'Paused',

  'listen.playerLabel': 'Background music',

  'listen.playMusic': 'Play music',

  'listen.pauseMusic': 'Pause music',

  'listen.nextTrack': 'Next track',

  'listen.previousTrack': 'Previous track',

  'listen.backgroundMusic': 'Background music',

  'listen.volume': 'Music volume',

  'listen.volumeLocked': 'Volume is controlled by the hardware buttons on iOS.',

  'listen.volumeDucked':
    'Music is turned down while a chapter is read aloud or a question is being written.',

  'listen.playlistFailed': 'The playlist could not be played.',

  'listen.playbackFailed':
    'Playback failed. Check that the file exists and the format is supported.',

  'listen.trackLoadFailed':
    'Could not load the track. Check the file paths in public/music/tracks.json.',

  'listen.noPlayableTracks':
    'No playable tracks. Check that every src in public/music/tracks.json points to a real file.',

  'listen.noPlayableTracksLeft': 'No playable tracks left. Check the files in public/music/.',

  'listen.skippedTrack': 'Skipped “{title}” — the file is missing or unreadable.',

  'listen.thisTrack': 'This track',

  'listen.dismissMessage': 'Dismiss message',

  'listen.needsTap': 'Your browser needs a tap before audio can start. Press play once.',

  'listen.loadingMusic': 'Loading music…',

  'listen.emptyNone':
    'No music yet. Add tracks to public/music/tracks.json to enable the background playlist.',

  'listen.emptyMissing':
    'Background music is off: public/music/tracks.json was not found.',

  'listen.emptyInvalid':
    'Background music is off: public/music/tracks.json is unreadable. Check the JSON format.',

  'listen.retry': 'Retry',
} as const;
