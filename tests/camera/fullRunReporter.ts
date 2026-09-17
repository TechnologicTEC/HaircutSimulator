import { readdirSync } from 'node:fs';
import { basename, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { FullResult, Reporter, TestCase } from '@playwright/test/reporter';
import { FIXTURES, fixtureExists } from './fixtures';

/**
 * Makes `npm run test:cam` mean one thing: all six fixtures, every time.
 *
 * SINCE THE SUITE SPLIT (2026-09-18) A FULL RUN IS TWO PHASES and prints two
 * lines, one per phase, each stating its own coverage: `@serial` on one worker
 * (the frame-rate gates, the per-phase timing table, the cadence sweep) and
 * everything else in parallel. Both must cover all six fixtures. A count from
 * one phase is that phase's count and the line names it; the full run's count
 * is the two added.
 *
 * The pass count from this suite goes into commit messages, and a count that
 * changes meaning between runs is the denominator trap in miniature — the same
 * error as averaging two quantities over different denominators, which the
 * camera-testing skill records as having fired twice already. A filtered run
 * reports a smaller number in the same shape as a full one, and nothing in the
 * output says which you are looking at. "61 passed" and "139 passed" were the
 * same suite.
 *
 * So every run ends with one canonical line stating its coverage, and a run that
 * does not cover all six fixtures fails rather than reporting an incomparable
 * number. Two ways that happens:
 *
 *   - a `--project=` filter, so some fixtures never ran
 *   - a missing Y4M, so a fixture's tests skipped instead of running. The
 *     footage is gitignored (video of real people), so a fresh clone hits this.
 *
 * Set CAM_PARTIAL=1 for a deliberate single-fixture debug run. It prints the
 * same line marked PARTIAL, says the number is not comparable, and exits clean.
 * Never quote a PARTIAL count in a commit message.
 */

const EXPECTED = FIXTURES.map((fixture) => fixture.name);

/**
 * Every spec file on disk, so a scope label cannot go stale when one is added.
 *
 * The suite splits by scope as well as by fixture: `test:cam` runs everything
 * and `test:cam:fast` runs only the assertions. Both cover 6/6 fixtures, so
 * fixture coverage alone no longer says which number you are looking at — and
 * two runs reporting different counts at full coverage is the same meaning-drift
 * this reporter exists to stop. The scope goes in the line.
 */
const ALL_SPECS = readdirSync(dirname(fileURLToPath(import.meta.url)))
  .filter((name) => name.endsWith('.spec.ts'))
  .sort();

/**
 * The gate: exactly what `test:cam:fast` runs. Sorted.
 *
 * `display.spec.ts` (D12 handedness) joined `mirror.spec.ts` here, and
 * `baselineFrameRate.spec.ts` (the fixed 24fps gate, moved out of
 * mirror.spec.ts to run first in a fresh browser) joined after.
 */
const GATE_SPECS = ['baselineFrameRate.spec.ts', 'display.spec.ts', 'mirror.spec.ts'];

/**
 * Spec files that ASSERT but run in the full suite only, because they are slow.
 * Everything not in either list prints diagnostic tables and asserts nothing.
 *
 * Named, so that a gate run says out loud which assertions it did not make.
 * "The gate passed" was a complete statement while every assertion lived in the
 * gate; since `displayIdentity.spec.ts` (20s frozen frame per fixture) moved out,
 * it is not, and the line has to say so.
 */
const FULL_ONLY_ASSERTION_SPECS = ['displayIdentity.spec.ts', 'rendered.spec.ts'];

export default class FullRunReporter implements Reporter {
  private readonly covered = new Set<string>();
  private readonly specs = new Set<string>();
  private passed = 0;
  private skipped = 0;
  private failed = 0;

  onTestEnd(test: TestCase): void {
    const project = test.parent.project()?.name;
    if (project !== undefined) this.covered.add(project);
    this.specs.add(basename(test.location.file));

    switch (test.outcome()) {
      case 'skipped':
        this.skipped += 1;
        break;
      case 'expected':
        this.passed += 1;
        break;
      default:
        this.failed += 1;
    }
  }

  /**
   * Which slice of the suite ran, inferred from the spec files rather than from
   * an env var, so it cannot disagree with what actually executed.
   */
  private scope(): string {
    // Read from the command line rather than an env var: npm scripts cannot set
    // one portably on Windows, and the flag that selects the phase is the
    // honest source for which phase this is.
    const argv = process.argv.join(' ');
    if (argv.includes('--grep-invert @serial')) {
      // No flag means the config default, which is one.
      const workers = /--workers=(\d+)/.exec(argv)?.[1] ?? '1';
      return `full run, parallel phase (${workers} workers)`;
    }
    if (argv.includes('--grep @serial')) {
      return 'full run, serial phase (@serial: frame rate, timings, cadence)';
    }
    const ran = [...this.specs].sort();
    if (ran.length === ALL_SPECS.length) return 'full';
    if (ran.length === GATE_SPECS.length && ran.every((name, i) => name === GATE_SPECS[i])) {
      return `gate (full-only assertions not run: ${FULL_ONLY_ASSERTION_SPECS.join(', ')})`;
    }
    return `partial scope: ${ran.join(' ')}`;
  }

  // Async because Reporter declares it so, not because anything here awaits.
  // Returning a status is how a reporter overrides the run's exit code.
  async onEnd(_result: FullResult): Promise<{ status: FullResult['status'] } | void> {
    const notRun = EXPECTED.filter((name) => !this.covered.has(name));
    const noFootage = FIXTURES.filter((fixture) => !fixtureExists(fixture)).map(
      (fixture) => fixture.name,
    );

    const counts = [
      `${this.passed} passed`,
      `${this.skipped} skipped`,
      ...(this.failed > 0 ? [`${this.failed} failed`] : []),
    ].join(', ');
    const coverage = `${this.covered.size}/${EXPECTED.length} fixtures, ${this.scope()}`;

    if (notRun.length === 0 && noFootage.length === 0) {
      // "Comparable" is a claim about the denominator, not about the run. Saying
      // it beside a failure count reads as a green light, which it is not — the
      // first version of this line printed "Comparable." under 9 failures.
      const verdict =
        this.failed > 0
          ? `Coverage is complete, but ${this.failed} failed — fix before quoting this count.`
          : 'Comparable.';

      // Only the full scope re-runs the diagnostic specs, and those specs ARE
      // the source of the §4 tables. Saying so on both lines is how a reader
      // notices the tables have gone stale relative to the code: a long run of
      // fast-scope passes means nothing has re-measured them.
      // The parallel phase carries the diagnostic specs, so it is the phase
      // that re-measures the §4 tables.
      const tables =
        this.scope() === 'full' || this.scope().startsWith('full run, parallel')
          ? 'Diagnostic specs re-ran: docs/SPEC.md §4 tables reflect this code.'
          : 'Diagnostics did NOT run — docs/SPEC.md §4 tables are as stale as the last full run.';

      // eslint-disable-next-line no-console
      console.log(`\ntest:cam — ${coverage}, ${counts}. ${verdict}\n${tables}`);
      return;
    }

    const reasons = [
      ...(notRun.length > 0 ? [`not run: ${notRun.join(', ')}`] : []),
      ...(noFootage.length > 0 ? [`no footage: ${noFootage.join(', ')}`] : []),
    ].join('; ');

    if (process.env.CAM_PARTIAL === '1') {
      // eslint-disable-next-line no-console
      console.log(
        `\ntest:cam — PARTIAL: ${coverage}, ${counts}. NOT comparable (${reasons}). Do not quote this count.`,
      );
      return;
    }

    // eslint-disable-next-line no-console
    console.error(
      `\ntest:cam — INCOMPLETE: ${coverage}, ${counts}. NOT comparable (${reasons}).\n` +
        `The pass count only means anything over all ${EXPECTED.length} fixtures. Run the full\n` +
        `suite, or set CAM_PARTIAL=1 for a deliberate partial run and do not quote its count.\n` +
        `Missing footage is rebuilt from tests/fixtures/camera/fixtures.md.`,
    );
    return { status: 'failed' };
  }
}
