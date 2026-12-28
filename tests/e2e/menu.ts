import type { Locator, Page } from '@playwright/test';

/** The menu: a button at the top on computers, "Settings" in the bar at the bottom on phones. */
export const menuButton = (page: Page): Locator => page.locator('[data-testid="header-menu-button"]:visible, [data-testid="phone-settings-button"]:visible');
