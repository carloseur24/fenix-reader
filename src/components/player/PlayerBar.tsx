/**
 * The global music bar on the reader page: playlist transport, track and
 * volume. Listen is not here.
 *
 * Listen is a first-class study tab owned by `StudyNav`; the bar used to carry
 * a headphones button that switched the rail, which made music and TTS share
 * one surface. That affordance is gone: this component only talks to
 * `useMusic()` and never reads the rail store.
 *
 * The bar sits in normal flow inside `.reader-stage` (a grid), so the reader's
 * last line is never covered — the stage reserves this height instead of
 * overlaying it. The actual `<audio>` element lives here and nowhere else;
 * `ListenPane` only talks to `speechSynthesis`.
 *
 * Music state, persistence, ducking and Media Session wiring live in
 * `use-music.ts`; this file is layout and labels. Ducking is unchanged: music
 * falls to 25 % while TTS speaks or the composer is focused.
 */
import { useRef } from 'react';
import { useMusic } from './use-music';
import { useT } from '../../i18n';
import { NextIcon, PauseIcon, PlayIcon, VolumeIcon } from './icons';
import './player.css';

export default function PlayerBar() {
  const { t } = useT();
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const music = useMusic(audioRef);
  const track = music.track;

  const volumeHint = music.volumeLocked
    ? t('listen.volumeLocked')
    : music.ducked
      ? t('listen.volumeDucked')
      : t('listen.volume');

  // The <audio> element is mounted even while the playlist is empty: useMusic
  // attaches its play/pause/ended/error listeners on the first effect pass, and
  // an element that appears later would never receive them.
  //
  // An empty playlist still renders the bar with a short empty-state message.
  // Hiding it made a shipped feature invisible ("does music exist at all?"), so
  // the bar doubles as the discovery surface and points at
  // `public/music/tracks.json`. While the manifest is loading the bar stays
  // hidden to avoid a flash on every reader open.
  const showBar =
    music.tracks.length > 0 || music.status === 'empty' || music.status === 'error';

  const emptyMessage =
    music.emptyReason === 'missing'
      ? t('listen.emptyMissing')
      : music.emptyReason === 'invalid'
        ? t('listen.emptyInvalid')
        : t('listen.emptyNone');

  return (
    <>
      <audio ref={audioRef} className="player-bar__audio" preload="metadata" />

      {showBar ? (
        <section
          className="player-bar"
          aria-label={t('listen.playerLabel')}
          data-player="music"
          data-ducked={music.ducked ? 'true' : 'false'}
          data-empty={music.tracks.length === 0 ? 'true' : 'false'}
        >
          <div className="player-bar__row">
            <div className="player-bar__main">
              {music.status === 'ready' && track ? (
                <>
                  <button
                    type="button"
                    className="player-bar__icon player-bar__icon--previous"
                    onClick={music.previous}
                    aria-label={t('listen.previousTrack')}
                  >
                    <NextIcon />
                  </button>

                  <button
                    type="button"
                    className="player-bar__play"
                    onClick={music.toggle}
                    aria-label={music.playing ? t('listen.pauseMusic') : t('listen.playMusic')}
                  >
                    {music.playing ? <PauseIcon /> : <PlayIcon />}
                  </button>

                  <button
                    type="button"
                    className="player-bar__icon"
                    onClick={music.next}
                    aria-label={t('listen.nextTrack')}
                  >
                    <NextIcon />
                  </button>

                  <div className="player-bar__meta">
                    <p className="player-bar__title" title={track.title}>
                      {track.title}
                    </p>
                    <p className="player-bar__sub" title={track.license}>
                      {track.license ? track.license : t('listen.backgroundMusic')} ·{' '}
                      {music.index + 1}/{music.tracks.length}
                    </p>
                  </div>

                  <div className="player-bar__volume" title={volumeHint}>
                    <VolumeIcon muted={music.volume === 0 || music.volumeLocked} />
                    <input
                      type="range"
                      min="0"
                      max="1"
                      step="0.01"
                      value={music.volume}
                      onChange={(event) => music.setVolume(Number(event.target.value))}
                      aria-label={t('listen.volume')}
                      disabled={music.volumeLocked}
                    />
                  </div>
                </>
              ) : music.status === 'error' ? (
                <>
                  <p className="player-bar__empty player-bar__empty--alert">
                    {music.error ?? t('listen.playlistFailed')}
                  </p>
                  <button
                    type="button"
                    className="player-bar__link"
                    onClick={music.retry}
                  >
                    {t('listen.retry')}
                  </button>
                </>
              ) : (
                <p className="player-bar__empty">
                  {music.status === 'empty'
                    ? emptyMessage
                    : t('listen.loadingMusic')}
                </p>
              )}
            </div>
          </div>

          {music.notice ? (
            <p className="player-bar__notice" role="status">
              {music.notice}{' '}
              <button
                type="button"
                className="player-bar__dismiss"
                onClick={music.dismissNotice}
                aria-label={t('listen.dismissMessage')}
              >
                ×
              </button>
            </p>
          ) : null}

          {music.blocked ? (
            <p className="player-bar__notice player-bar__notice--alert" role="alert">
              {t('listen.needsTap')}
            </p>
          ) : null}

          {music.error && music.status !== 'error' ? (
            <p className="player-bar__notice player-bar__notice--alert" role="alert">
              {music.error}
            </p>
          ) : null}
        </section>
      ) : null}
    </>
  );
}
