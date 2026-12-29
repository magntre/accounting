import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';

const WCAG = ['wcag2a', 'wcag2aa', 'wcag21a', 'wcag21aa', 'wcag22aa'];

export async function accessibilityFaults(page: Page): Promise<string[]> {
  const loaded = await Promise.all(page.frames().map((frame) => frame.evaluate(() => 'axe' in window).catch(() => false)));
  const { violations } = await new AxeBuilder({ page, ...(loaded.every(Boolean) && { axeSource: ';' }) }).options({ resultTypes: ['violations'] }).withTags(WCAG).setLegacyMode().analyze();
  return violations.flatMap((violation) => violation.nodes.map((node) => `${violation.id}: ${node.target.join(' ')}`));
}
