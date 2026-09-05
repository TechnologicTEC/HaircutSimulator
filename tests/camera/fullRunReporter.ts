import type { FullResult, Reporter, TestCase } from '@playwright/test/reporter';
import { FIXTURES, fixtureExists } from './fixtures';

/**
 * Makes `npm run test:cam` mean one thing: all six fixtures, every time.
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

export default class FullRunReporter implements Reporter {
  private readonly covered = new Set<string>();
  private passed = 0;
  private skipped = 0;
  private failed = 0;

  onTestEnd(test: TestCase): void {
    const project = test.parent.project()?.name;
    if (project !== undefined) this.covered.add(project);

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
    const coverage = `${this.covered.size}/${EXPECTED.length} fixtures`;

    if (notRun.length === 0 && noFootage.length === 0) {
      // "Comparable" is a claim about the denominator, not about the run. Saying
      // it beside a failure count reads as a green light, which it is not — the
      // first version of this line printed "Comparable." under 9 failures.
      const verdict =
        this.failed > 0
          ? `Coverage is complete, but ${this.failed} failed — fix before quoting this count.`
          : 'Comparable.';
      // eslint-disable-next-line no-console
      console.log(`\ntest:cam — ${coverage}, ${counts}. ${verdict}`);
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
