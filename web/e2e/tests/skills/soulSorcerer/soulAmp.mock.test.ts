import { test, expect } from '../../../fixtures/protocolHarness.fixture';
import {
  soulAmpScenario,
  soulAmpStartupPrompt,

  SS_SOUL_AMP_SKILL_ID,
} from '../../../scenarios/soulSorcerer';

test.describe('soulSorcerer soulAmp protocol harness', () => {
  test('activate soulAmp with gem', async ({ page, protocolHarness }) => {
    await protocolHarness.bootGame(soulAmpScenario({ gems: 1 }));

    // Open the real startup selection window

    // Server offers the startup skill before payment
    await protocolHarness.pushServerMessage(soulAmpStartupPrompt());
    await expect(page.getByTestId('skill-choice-docked')).toBeVisible();
    // Confirm the startup activation
    await page.getByTestId('decision-confirm-btn').click();
    await protocolHarness.expectSubmitAction({
      action_type: 'Select',
      option_indexes: [0],
    });
  });

  test('activate soulAmp with multiple gems', async ({ page, protocolHarness }) => {
    await protocolHarness.bootGame(soulAmpScenario({ gems: 2 }));

    await protocolHarness.pushServerMessage(soulAmpStartupPrompt());
    await expect(page.getByTestId('skill-choice-docked')).toBeVisible();
    await page.getByTestId('decision-confirm-btn').click();
    await protocolHarness.expectSubmitAction({
      action_type: 'Select',
      option_indexes: [0],
    });
  });

  test('decline soulAmp activation', async ({ page, protocolHarness }) => {
    await protocolHarness.bootGame(soulAmpScenario({ gems: 1 }));

    await protocolHarness.pushServerMessage(soulAmpStartupPrompt());
    // Decline before activating or paying the skill
    await page.getByTestId('prompt-option-skip').click();
    await protocolHarness.expectSubmitAction({
      action_type: 'Select',
      option_indexes: [1],
    });
  });

  test('soulAmp not available without gems', async ({ page, protocolHarness }) => {
    await protocolHarness.bootGame(soulAmpScenario({ gems: 0 }));

    // Skill should not be available since gem < 1
    await expect(page.getByTestId(`skill-${SS_SOUL_AMP_SKILL_ID}`)).not.toBeVisible();
  });
});