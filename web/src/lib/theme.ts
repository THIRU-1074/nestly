// Per-PG theming: the PG's accent colour drives --accent; --on-accent picks readable text.

/** Used only when a PG has no accent of its own: Nestly's indigo (matches tokens.css). */
export const DEFAULT_ACCENT = '#343A86';

function luminance(hex: string): number {
  const m = /^#?([0-9a-f]{6})$/i.exec(hex);
  if (!m) return 0;
  const n = parseInt(m[1] as string, 16);
  const channels = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  });
  const [r = 0, g = 0, b = 0] = channels;
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

export function applyAccent(accent: string | null | undefined): void {
  const color = accent && /^#[0-9a-f]{6}$/i.test(accent) ? accent : DEFAULT_ACCENT;
  const root = document.documentElement;
  root.style.setProperty('--accent', color);
  root.style.setProperty('--on-accent', luminance(color) > 0.45 ? '#1c1917' : '#ffffff');
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', color);
}
