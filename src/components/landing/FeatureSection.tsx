/**
 * One capability, one small demonstration.
 *
 * Server-rendered: no client directive, no hydration, no request. The section
 * alternates copy and demo sides with CSS only, so the markup order stays
 * reading order on a phone and on a wide screen.
 */
import type { FeatureStoryCopy } from './copy';
import { FeatureDemo } from './FeatureDemo';

interface Props {
  feature: FeatureStoryCopy;
}

export function FeatureSection({ feature }: Props) {
  const headingId = `feature-${feature.id}-title`;

  return (
    <section
      className="landing-feature"
      id={`feature-${feature.id}`}
      data-feature={feature.id}
      aria-labelledby={headingId}
    >
      <div className="landing-feature__copy">
        <p className="landing-feature__eyebrow">{feature.eyebrow}</p>
        <h2 className="landing-feature__title" id={headingId}>
          {feature.title}
        </h2>
        <p className="landing-feature__body">{feature.body}</p>
        <ul className="landing-feature__points">
          {feature.points.map((point) => (
            <li key={point}>{point}</li>
          ))}
        </ul>
      </div>
      <div className="landing-feature__demo">
        <FeatureDemo demo={feature.demo} label={feature.demoLabel} />
      </div>
    </section>
  );
}
