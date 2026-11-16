import { test } from '../../../fixtures/protocolHarness.fixture';
import {
  darkReleaseScenario,
  magicLancerStartupPrompt,
  ML_DARK_RELEASE_SKILL_ID,
} from '../../../scenarios/magicLancer';

test.describe('magic lancer dark release protocol harness', () => {
  test('activate skill sends SubmitAction', async ({ page, protocolHarness }) => {
    await protocolHarness.bootGame(darkReleaseScenario());

    await protocolHarness.pushServerMessage(magicLancerStartupPrompt(ML_DARK_RELEASE_SKILL_ID));
    await page.getByTestId('decision-confirm-btn').click();
    await protocolHarness.expectSubmitAction({
      action_type: 'Select',
      option_indexes: [0],
    });
  });
});
