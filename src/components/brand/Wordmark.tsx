import './brand-lockup.css';

export interface WordmarkProps {
  /** Lockup orientation. Horizontal is the app-header default. */
  variant?: 'horizontal' | 'stacked';
  /** Lockup scale. sm = 18px, md = 22px, lg = 30px. */
  size?: 'sm' | 'md' | 'lg';
  /** Ink tone. `auto` follows html[data-theme="night"]. */
  tone?: 'auto' | 'light' | 'dark';
}

/**
 * The fenixReader lockup as text plus the locked isotipo. Decorative image,
 * textual accessible name; not a link unless the caller wraps it in one.
 */
export default function Wordmark({
  variant = 'horizontal',
  size = 'md',
  tone = 'auto',
}: WordmarkProps) {
  return (
    <span
      className={`fr-wordmark fr-wordmark--${variant} fr-wordmark--${size}`}
      data-tone={tone}
    >
      <img
        className="fr-wordmark__mark fr-wordmark__mark--light"
        src="/brand/fenixReader-isotipo-light.png"
        alt=""
        width={524}
        height={654}
        decoding="async"
      />
      <img
        className="fr-wordmark__mark fr-wordmark__mark--dark"
        src="/brand/fenixReader-isotipo-dark.png"
        alt=""
        width={527}
        height={650}
        decoding="async"
      />
      <span className="fr-wordmark__text">
        <span className="fr-wordmark__fenix">fenix</span>
        <span className="fr-wordmark__reader">Reader</span>
      </span>
    </span>
  );
}
