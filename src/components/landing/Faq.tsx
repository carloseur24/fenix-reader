/**
 * Native disclosure FAQ. No island, no JavaScript: `<details>`/`<summary>`
 * already gives keyboard operation, focus and screen-reader semantics. The
 * marker is decoration; the summary text is the control.
 */
import type { FaqCopy } from './copy';

interface Props {
  copy: FaqCopy;
}

export function Faq({ copy }: Props) {
  return (
    <section className="faq" id="faq" aria-labelledby="faq-title">
      <header className="faq__head">
        <p className="faq__eyebrow">{copy.eyebrow}</p>
        <h2 className="faq__title" id="faq-title">
          {copy.title}
        </h2>
      </header>

      <div className="faq__list">
        {copy.items.map((item) => (
          <details className="faq__item" key={item.question}>
            <summary className="faq__question">
              <span>{item.question}</span>
              <span className="faq__marker" aria-hidden="true">
                +
              </span>
            </summary>
            <p className="faq__answer">{item.answer}</p>
          </details>
        ))}
      </div>
    </section>
  );
}
