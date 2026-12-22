import { Injectable, signal } from '@angular/core';

export type ToastType = 'success' | 'error' | 'warning' | 'info';

export interface Toast {
  id: number;
  message: string;
  type: ToastType;
}

@Injectable({
  providedIn: 'root',
})
export class ToastService {
  toasts = signal<Toast[]>([]);
  private seq = 0;

  show(message: string, type: ToastType = 'success', durationMs?: number) {
    const id = Date.now() * 1000 + (++this.seq % 1000);
    this.toasts.update(current => [...current, { id, message, type }]);

    const tiempo = durationMs ?? (type === 'info' ? 6000 : 3500);
    setTimeout(() => {
      this.remove(id);
    }, tiempo);
  }

  showSuccess(message: string) {
    this.show(message, 'success');
  }

  showError(message: string) {
    this.show(message, 'error');
  }

  showWarning(message: string) {
    this.show(message, 'warning');
  }

  showInfo(message: string, durationMs = 6000) {
    this.show(message, 'info', durationMs);
  }

  remove(id: number) {
    this.toasts.update(current => current.filter(t => t.id !== id));
  }
}