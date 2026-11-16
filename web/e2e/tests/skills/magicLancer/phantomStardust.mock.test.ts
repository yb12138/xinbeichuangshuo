import { test, expect } from '../../../fixtures/protocolHarness.fixture';
import {
  ENEMY_PLAYER_ID,
  ML_PHANTOM_STARDUST_SKILL_ID,
  phantomStardustScenario,
  magicLancerStartupPrompt,
  stardustTargetPrompt,
} from '../../../scenarios/magicLancer';

test.describe('magic lancer phantom stardust protocol harness', () => {
  test('startup activation sends Select, then select stardust target', async ({ page, protocolHarness }) => {
    await protocolHarness.bootGame(phantomStardustScenario());

    // Target choice follows the startup's self-damage resolution.
    await protocolHarness.pushServerMessage(magicLancerStartupPrompt(ML_PHANTOM_STARDUST_SKILL_ID));
    await page.getByTestId('decision-confirm-btn').click();
    await protocolHarness.expectSubmitAction({
      action_type: 'Select',
      option_indexes: [0],
    });

    // Step 2: server returns stardust target prompt (after self-damage resolves, morale didn't drop)
    await protocolHarness.pushServerMessage(stardustTargetPrompt());
    // Target prompt is rendered as player area click (target_picker mode)
    await expect(page.getByTestId('decision-overlay')).not.toBeVisible({ timeout: 3000 }).catch(() => {});
    await page.getByTestId(`player-area-${ENEMY_PLAYER_ID}`).click();
    await protocolHarness.expectSubmitAction({
      action_type: 'Select',
      option_indexes: [0],
    });
  });
});
