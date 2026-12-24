/**
 * The six small feature miniatures.
 *
 * These are documents, not widgets: the page renders them on the server and
 * never hydrates them. Every element is a `span`, `div` or `p`; there are no
 * fake buttons in the tab order. The whole figure is exposed as one image with
 * a localized description, so assistive technology gets the point once instead
 * of hearing a mock interface read as real controls.
 *
 * Text comes from `copy.ts`; the amber marks are CSS, not an image, and no
 * request leaves the page.
 */
import type { CSSProperties } from 'react';
import type { FeatureDemoCopy } from './copy';

interface Props {
  demo: FeatureDemoCopy;
  label: string;
}

function TranslateDemo({ demo }: { demo: Extract<FeatureDemoCopy, { kind: 'translate' }> }) {
  return (
    <div className="fd fd--translate">
      <div className="fd-page">
        <p className="fd-page__kicker">{demo.pageKicker}</p>
        <p className="fd-page__text">
          <mark className="fd-mark">{demo.source}</mark> With an anxiety that
          almost amounted to agony, I collected the instruments of life around
          me.
        </p>
      </div>
      <div className="fd-card">
        <div className="fd-card__head">
          <span className="fd-card__tag">{demo.tag}</span>
          <span className="fd-langs" aria-hidden="true">
            <span>EN</span>
            <span className="is-active">ES</span>
          </span>
        </div>
        <p className="fd-card__translated" lang="es">
          {demo.translated}
        </p>
        <p className="fd-card__meta">{demo.meta}</p>
      </div>
    </div>
  );
}

function NotesDemo({ demo }: { demo: Extract<FeatureDemoCopy, { kind: 'notes' }> }) {
  return (
    <div className="fd fd--notes">
      <div className="fd-note">
        <p className="fd-note__kicker">{demo.kicker}</p>
        <p className="fd-note__quote">{demo.quote}</p>
        <p className="fd-note__body">{demo.note}</p>
        <div className="fd-chips">
          {demo.groups.map((group) => (
            <span className="fd-chip" key={group}>
              {group}
            </span>
          ))}
        </div>
      </div>
      <div className="fd-vocab">
        <div className="fd-vocab__head">
          <p className="fd-vocab__word">{demo.vocabWord}</p>
          <span className="fd-vocab__tag">{demo.vocabTag}</span>
        </div>
        <p className="fd-vocab__pos">{demo.vocabPos}</p>
        <p className="fd-vocab__meaning">{demo.vocabMeaning}</p>
      </div>
    </div>
  );
}

function ListenDemo({ demo }: { demo: Extract<FeatureDemoCopy, { kind: 'listen' }> }) {
  return (
    <div className="fd fd--listen">
      <div className="fd-listen__head">
        <span className="fd-play" aria-hidden="true">
          ▶
        </span>
        <span className="fd-rate">{demo.rate}</span>
        <span className="fd-listen__status">{demo.status}</span>
      </div>
      <p className="fd-sentence">
        {demo.words.map((word, index) => (
          <span
            className="fd-word"
            key={`${word}-${index}`}
            style={{ '--i': index } as CSSProperties}
          >
            {word}{' '}
          </span>
        ))}
      </p>
      <span className="fd-track">
        <span className="fd-track__fill" />
      </span>
    </div>
  );
}

function CompareDemo({ demo }: { demo: Extract<FeatureDemoCopy, { kind: 'compare' }> }) {
  return (
    <div className="fd fd--compare">
      <div className="fd-compare__head">
        <span className="fd-card__tag">{demo.kicker}</span>
      </div>
      <div className="fd-compare__grid">
        {demo.books.map((book) => (
          <div className="fd-compare__col" key={book.title}>
            <p className="fd-compare__book">{book.title}</p>
            <p className="fd-compare__note">{book.note}</p>
            <p className="fd-compare__chapter">{book.chapter}</p>
          </div>
        ))}
      </div>
      <p className="fd-compare__status">{demo.status}</p>
    </div>
  );
}

function AskDemo({ demo }: { demo: Extract<FeatureDemoCopy, { kind: 'ask' }> }) {
  return (
    <div className="fd fd--ask">
      <p className="fd-ask__question">
        <span className="fd-ask__mark" aria-hidden="true">
          ?
        </span>
        {demo.question}
      </p>
      <div className="fd-ask__answer">
        <p>{demo.answer}</p>
        <div className="fd-cites">
          {demo.citations.map((citation) => (
            <span className="fd-cite" key={citation}>
              {citation}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
}

function PrivateDemo({ demo }: { demo: Extract<FeatureDemoCopy, { kind: 'private' }> }) {
  return (
    <div className="fd fd--private">
      <div className="fd-device">
        <p className="fd-device__bar">{demo.device}</p>
        <div className="fd-device__shelf" aria-hidden="true">
          <span className="fd-spine fd-spine--navy" />
          <span className="fd-spine fd-spine--gold" />
          <span className="fd-spine fd-spine--paper" />
          <span className="fd-spine fd-spine--ink" />
        </div>
      </div>
      <div className="fd-privacy">
        {demo.rows.map((row) => (
          <p className="fd-privacy__row" key={row}>
            <span className="fd-check" aria-hidden="true">
              ✓
            </span>
            {row}
          </p>
        ))}
        <p className="fd-privacy__cloud">{demo.cloud}</p>
      </div>
    </div>
  );
}

export function FeatureDemo({ demo, label }: Props) {
  return (
    <figure
      className="feature-demo"
      data-demo-figure={demo.kind}
      role="img"
      aria-label={label}
    >
      {demo.kind === 'translate' && <TranslateDemo demo={demo} />}
      {demo.kind === 'notes' && <NotesDemo demo={demo} />}
      {demo.kind === 'listen' && <ListenDemo demo={demo} />}
      {demo.kind === 'compare' && <CompareDemo demo={demo} />}
      {demo.kind === 'ask' && <AskDemo demo={demo} />}
      {demo.kind === 'private' && <PrivateDemo demo={demo} />}
    </figure>
  );
}
