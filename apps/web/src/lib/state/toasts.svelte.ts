/** Short messages shown at the corner of the screen. */
export interface Toast {
  id: number;
  tone: 'ok' | 'bad' | 'info';
  text: string;
  action?: { label: string; href: string };
}

let next = 1;

class Toasts {
  items = $state<Toast[]>([]);

  push(tone: Toast['tone'], text: string, action?: Toast['action']): void {
    const toast: Toast = { id: next++, tone, text, ...(action ? { action } : {}) };
    this.items = [...this.items, toast];
    setTimeout(() => this.dismiss(toast.id), tone === 'bad' ? 9000 : 4500);
  }

  ok(text: string, action?: Toast['action']): void {
    this.push('ok', text, action);
  }

  bad(text: string): void {
    this.push('bad', text);
  }

  info(text: string): void {
    this.push('info', text);
  }

  dismiss(id: number): void {
    this.items = this.items.filter((t) => t.id !== id);
  }
}

export const toasts = new Toasts();
