import { screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

/**
 * 测试辅助：通过真实点击流程在 CustomSelect 中选择选项。
 * 先点击触发器展开 listbox，再在浮层中点击目标 option。
 */
export async function pickSelectOption(trigger: HTMLElement, optionName: string | RegExp): Promise<void> {
  if (trigger.getAttribute('aria-expanded') !== 'true') {
    await userEvent.click(trigger);
  }
  const listboxId = trigger.getAttribute('aria-controls');
  const listbox = listboxId ? document.getElementById(listboxId) : null;
  const scope = listbox ? within(listbox) : screen;
  await userEvent.click(await scope.findByRole('option', { name: optionName }));
}