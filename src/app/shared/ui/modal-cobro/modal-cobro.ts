import { Component, input, output, signal, effect, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ToastService } from '../../../core/services/toast';

@Component({
  selector: 'app-modal-cobro',
  standalone: true,
  imports: [CommonModule, FormsModule],
  templateUrl: './modal-cobro.html',
})
export class ModalCobroComponent {
  private toast = inject(ToastService);

  isOpen = input.required<boolean>();
  cobro = input<any>(null);

  onClose = output<void>();
  onConfirm = output<string>();

  metodoPagoSeleccionado = signal<string>('Yape');
  isProcessing = signal<boolean>(false);

  esPagoMixto = signal<boolean>(false);
  formaPago1 = signal<string>('');
  formaPago2 = signal<string>('');
  montoPago1 = signal<number>(0);

  constructor() {
    effect(() => {
      const abierto = this.isOpen();
      const item = this.cobro();

      // Resetea siempre el estado de procesamiento al abrir o cerrar el modal
      this.isProcessing.set(false);

      if (abierto && item) {
        this.esPagoMixto.set(false);
        this.metodoPagoSeleccionado.set('Yape');
        this.formaPago1.set('');
        this.formaPago2.set('');
        this.montoPago1.set(0);
      }
    });
  }

  getMontoRestante(): number {
    const total = Number(this.cobro()?.monto) || 0;
    const pagado1 = Number(this.montoPago1()) || 0;
    const restante = total - pagado1;
    return restante > 0 ? restante : 0;
  }

  toggleMixto(event: Event) {
    const isChecked = (event.target as HTMLInputElement).checked;
    this.esPagoMixto.set(isChecked);
  }

  confirmar() {
    if (this.isProcessing()) return;

    let metodoFinal = this.metodoPagoSeleccionado();

    if (this.esPagoMixto()) {
      const pago1 = Number(this.montoPago1()) || 0;
      if (!this.formaPago1() || !this.formaPago2() || pago1 <= 0) {
        this.toast.show('Completa ambos métodos y el monto del pago dividido.', 'error');
        return;
      }
      const monto2 = this.getMontoRestante();
      metodoFinal = `${this.formaPago1()} (S/ ${pago1}) + ${this.formaPago2()} (S/ ${monto2})`;
    }

    this.isProcessing.set(true);
    this.onConfirm.emit(metodoFinal);
  }
}