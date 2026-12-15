// Single keyboard focus stop per tab list, with automatic arrow-key activation.
export function selectTab(tabs: readonly HTMLButtonElement[], selected: HTMLButtonElement) {
  for (const tab of tabs) {
    tab.setAttribute('aria-selected', String(tab === selected));
    tab.tabIndex = tab === selected ? 0 : -1;
  }
}

export function bindTabs(tabs: readonly HTMLButtonElement[], activate: (tab: HTMLButtonElement) => void) {
  tabs.forEach((tab, index) => {
    tab.onclick = () => activate(tab);
    tab.onkeydown = (e) => {
      if (e.altKey || e.ctrlKey || e.metaKey) return;
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(e.key)) return;
      e.preventDefault();
      const next =
        e.key === 'Home'
          ? tabs[0]
          : e.key === 'End'
            ? tabs.at(-1)!
            : tabs[(index + (e.key === 'ArrowRight' ? 1 : -1) + tabs.length) % tabs.length];
      next.focus();
      next.click();
    };
  });
}
