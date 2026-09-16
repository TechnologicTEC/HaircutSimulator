import type { Page } from '@playwright/test';

/**
 * Reads the session distribution table out of the Mirror diagnostics.
 *
 * SHARED BY `tests/camera/window.spec.ts` AND `tests/local/webcam.spec.ts` ON
 * PURPOSE. Two copies of an instrument kept in step by hand is the defect SPEC
 * section 8 already records against `rampSample` versus `recolour.frag`; a
 * scraper is smaller than a shader and the failure mode is identical -- one copy
 * gets a row added, the other silently keeps reporting the old set.
 *
 * It is a DOM reader and nothing else. It holds no fixture list, no config and
 * no project names, so importing it does not couple the local clips to the
 * standing six -- see the header of `tests/local/clip.ts` for what that
 * separation is protecting.
 *
 * WHY DISTRIBUTIONS RATHER THAN THE DIAGNOSTIC READINGS. Every quantity here is
 * smoothed, lagged or accumulated: the D9 window is smoothed and lags the hair,
 * the D6 reference is smoothed, and the clamp fractions are computed against
 * both. A point estimate of any of them measures where the lag happened to sit
 * at one instant. Three wrong conclusions in this project have come from exactly
 * that -- ADR 0002's threshold table, the 60%/85.6% the soft knee was designed
 * against, and the face-detection rate read through a half-clip window. The
 * `data-diag` attributes named in a spec's point-estimate list are the LATEST
 * READING and are printed only so a reader can see how far the instant sits from
 * the mean.
 */

/** One row of the table, with mean and sd at full precision rather than as displayed. */
export interface DistributionRow {
  readonly label: string;
  /** Empty when the row is absent, which is not the same as a row of zeroes. */
  readonly present: boolean;
  readonly mean: number;
  readonly sd: number;
  /** Session percentiles. NaN when retention overflowed — see `Distribution`. */
  readonly p50: number;
  readonly p95: number;
  /** Displayed text, 3dp -- the table does not carry min/max at full precision. */
  readonly min: string;
  readonly max: string;
}

/**
 * The rows that say where the D9 window sits relative to the pixels.
 *
 * `window offset low/high` is `normalised edge - raw edge`: the SPEC section 8
 * mismatch as a number. The clamp rows are computed on the CPU in `windowFit`,
 * comparing NORMALISED samples against the same NORMALISED window, so they are
 * internally consistent and say nothing on their own about what the shader --
 * which compares a RAW `lab.x` against that normalised window -- does. Read the
 * offsets as the displacement and the clamp rows as the behaviour without it.
 */
export const WINDOW_ROWS = [
  'clamped low',
  'clamped high',
  'clamped left',
  'clamped right',
  // Where each half sits IN the window, which the clamped fractions cannot say.
  // A lagging window clamps both halves alike and the split between them is the
  // geometry at that instant; a half whose MEDIAN sits near the low edge while
  // the window is steady is a standing property of the subject instead. Read
  // all six against `window low` and `window high`, which are the same
  // reading's window in the same normalised space.
  'window low',
  'window high',
  'left p5',
  'left p50',
  'right p5',
  'right p50',
  'left sd',
  'right sd',
  'raw window width',
  'norm window width',
  'window width ratio',
  'window offset low',
  'window offset high',
  'tail below depth',
  'tail below max depth',
  'tail below p95',
  'tail below p99',
  'tail below count',
  'tail below spread',
  'tail above depth',
] as const;

const slug = (label: string): string => `dist-${label.replace(/ /g, '-')}`;

/**
 * Read the named rows. Absent rows come back marked absent rather than omitted,
 * so a spec that asks for a row that no longer exists reports that instead of
 * quietly shortening its own table.
 */
export async function readDistributionRows(
  page: Page,
  labels: readonly string[],
): Promise<DistributionRow[]> {
  return page.evaluate((wanted: { label: string; slug: string }[]) => {
    return wanted.map(({ label, slug: id }) => {
      const meanCell = document.querySelector(`[data-diag="${id}-mean"]`);
      const sdCell = document.querySelector(`[data-diag="${id}-sd"]`);
      const p50Cell = document.querySelector(`[data-diag="${id}-p50"]`);
      const p95Cell = document.querySelector(`[data-diag="${id}-p95"]`);
      if (meanCell === null || sdCell === null) {
        return { label, present: false, mean: 0, sd: 0, p50: 0, p95: 0, min: '', max: '' };
      }
      const cells = Array.from(meanCell.closest('tr')?.querySelectorAll('td') ?? []);
      return {
        label,
        present: true,
        mean: Number(meanCell.getAttribute('data-value') ?? 'NaN'),
        sd: Number(sdCell.getAttribute('data-value') ?? 'NaN'),
        p50: Number(p50Cell?.getAttribute('data-value') ?? 'NaN'),
        p95: Number(p95Cell?.getAttribute('data-value') ?? 'NaN'),
        // Cell order is mean, sd, p50, p95, min, max -- indices shift whenever a
        // column is added to the table, and a wrong index here reports one
        // statistic under another statistic's name rather than failing.
        min: cells[4]?.textContent?.trim() ?? '',
        max: cells[5]?.textContent?.trim() ?? '',
      };
    });
  }, labels.map((label) => ({ label, slug: slug(label) })));
}

/**
 * How many colour readings back the distributions.
 *
 * Printed beside them always. A mean over four readings and a mean over sixty
 * are different findings and the table does not distinguish them; the camera
 * testing skill's third trap is a window shorter than the thing it measures,
 * and n is how that is caught.
 */
export async function readingCount(page: Page): Promise<number> {
  const el = await page.$('[data-diag="readingCount"]');
  if (el === null) return 0;
  return Number((await el.getAttribute('data-value')) ?? 'NaN');
}

/** `label | mean | sd | min | max`, aligned, for a console block. */
export function formatRows(rows: readonly DistributionRow[]): string[] {
  return rows.map((row) =>
    row.present
      ? `  ${row.label.padEnd(16)} ${row.mean.toFixed(4).padStart(9)} ± ${row.sd
          .toFixed(4)
          .padStart(8)}   p50 ${row.p50.toFixed(4).padStart(8)}  p95 ${row.p95
          .toFixed(4)
          .padStart(8)}   [${row.min}, ${row.max}]`
      : `  ${row.label.padEnd(20)} ABSENT -- the row is no longer in the diagnostics table`,
  );
}
