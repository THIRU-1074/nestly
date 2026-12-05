import { IconStar } from '../../components/Icons';

export type Rating = 1 | 2 | 3 | 4 | 5;
const VALUES: Rating[] = [1, 2, 3, 4, 5];
const WORDS: Record<Rating, string> = { 1: 'Poor', 2: 'Not great', 3: 'Okay', 4: 'Good', 5: 'Loved it' };

/** A 1–5 star picker (radio group). */
export function StarPicker({ value, onChange }: { value: Rating | 0; onChange: (r: Rating) => void }) {
  return (
    <div className="stack-sm">
      <div className="stars" role="radiogroup" aria-label="Rating">
        {VALUES.map((v) => (
          <button
            key={v}
            type="button"
            role="radio"
            aria-checked={value === v}
            aria-label={`${v} star${v === 1 ? '' : 's'}: ${WORDS[v]}`}
            className={`stars__star ${value >= v ? 'is-on' : ''}`}
            onClick={() => onChange(v)}
          >
            <IconStar size={28} filled={value >= v} />
          </button>
        ))}
      </div>
      <p className="small muted" aria-live="polite">
        {value ? WORDS[value] : 'Tap a star'}
      </p>
    </div>
  );
}

/** Read-only stars. */
export function StarsView({ rating }: { rating: number }) {
  return (
    <span className="stars stars--static" role="img" aria-label={`${rating} out of 5 stars`}>
      {VALUES.map((v) => (
        <IconStar key={v} size={14} filled={rating >= v} className={rating >= v ? 'is-on' : ''} />
      ))}
    </span>
  );
}
