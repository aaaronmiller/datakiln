export type Theme = 'kiln' | 'bisque';

class ThemeState {
  current = $state<Theme>((typeof document !== 'undefined' && (document.documentElement.dataset.theme as Theme)) || 'kiln');

  set(theme: Theme): void {
    this.current = theme;
    document.documentElement.dataset.theme = theme;
    try {
      localStorage.setItem('datakiln.theme', theme);
    } catch {
      // Storage can be unavailable; the choice then lasts for this visit only.
    }
  }

  toggle(): void {
    this.set(this.current === 'kiln' ? 'bisque' : 'kiln');
  }
}

export const theme = new ThemeState();
