import { Component, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { StaffService } from '../../../core/services/staff';
import { ToastService } from '../../../core/services/toast';
import { TurnosService } from '../../../core/services/turnos';
import { ModalConfirmComponent } from '../modal-confirm/modal-confirm';

@Component({
  selector: 'app-orden-atencion',
  standalone: true,
  imports: [CommonModule, ModalConfirmComponent],
  templateUrl: './orden-atencion.html',
  styles: [`
    .hide-scroll::-webkit-scrollbar { display: none; }
    .hide-scroll { -ms-overflow-style: none; scrollbar-width: none; }
  `],
})
export class OrdenAtencionComponent {
  staffService = inject(StaffService);
  toastService = inject(ToastService);
  turnosService = inject(TurnosService);

  isLiberacionesOpen = signal<boolean>(false);

  confirmConfig = signal({
    isOpen: false,
    title: '',
    message: '',
    type: 'danger' as 'danger' | 'info',
    confirmText: '',
    action: () => {},
  });

  selectElementAManejar: HTMLSelectElement | null = null;
  estadoOriginal: string = 'descanso';

  private mismoBarbero(a?: string, b?: string): boolean {
    return (a || '').trim().toLowerCase() === (b || '').trim().toLowerCase();
  }

  toggleLiberaciones() {
    const nuevoEstado = !this.isLiberacionesOpen();
    this.isLiberacionesOpen.set(nuevoEstado);
    if (nuevoEstado) {
      this.staffService.marcarLiberacionesLeidas();
    }
  }

  barberosOrdenados = computed(() => {
    const lista = [
      ...this.staffService.empleados().filter(e => e.rol === 'barbero' && e.activo),
    ];
    return lista.sort((a, b) => {
      const getPriority = (estado?: string) => {
        if (estado === 'disponible') return 1;
        if (estado === 'ocupado') return 2;
        if (estado === 'pausa') return 3;
        return 4; // descanso
      };
      const pA = getPriority(a.estado_asistencia);
      const pB = getPriority(b.estado_asistencia);

      if (pA !== pB) return pA - pB;

      if (a.estado_asistencia === 'disponible' && b.estado_asistencia === 'disponible') {
        const timeA = a.ultima_vez_disponible
          ? new Date(a.ultima_vez_disponible).getTime()
          : 0;
        const timeB = b.ultima_vez_disponible
          ? new Date(b.ultima_vez_disponible).getTime()
          : 0;
        if (timeA !== timeB) return timeA - timeB;
      }
      return (a.id || 0) - (b.id || 0);
    });
  });

  cambiarEstadoBarbero(id: number, event: Event) {
    const target = event.target as HTMLSelectElement;
    const nuevoEstado = target.value as 'disponible' | 'ocupado' | 'pausa' | 'descanso';
    const barbero = this.staffService.empleados().find(e => e.id === id);

    // Evita reiniciar la hora de cola si ya estaba en ese mismo estado
    if ((barbero?.estado_asistencia || 'descanso') === nuevoEstado) {
      return;
    }

    const tieneCorteActivo = this.turnosService
      .turnos()
      .some(
        t => this.mismoBarbero(t.barbero, barbero?.nombre) && t.estado === 'in_progress'
      );

    if (tieneCorteActivo && nuevoEstado !== 'ocupado') {
      this.selectElementAManejar = target;
      this.estadoOriginal = barbero?.estado_asistencia || 'descanso';

      this.confirmConfig.set({
        isOpen: true,
        title: 'Barbero en un Corte',
        message: `El barbero ${barbero?.nombre?.split(' ')[0]} tiene un corte activo en este momento.\n\nSi olvidó cerrarlo en su aplicación, te recomendamos cerrarlo primero desde la Agenda. ¿Estás seguro de forzar su estado a ${nuevoEstado}?`,
        type: 'danger',
        confirmText: 'Sí, Forzar Cambio',
        action: () => {
          const selectRef = this.selectElementAManejar;
          this.selectElementAManejar = null;
          this.confirmConfig.update(c => ({ ...c, isOpen: false }));
          this.ejecutarCambio(id, nuevoEstado, selectRef);
        },
      });
      return;
    }

    this.ejecutarCambio(id, nuevoEstado, target);
  }

  async ejecutarCambio(
    id: number,
    nuevoEstado: string,
    selectRef?: HTMLSelectElement | null
  ) {
    const barbero = this.staffService.empleados().find(e => e.id === id);
    const nombreBarbero = barbero?.nombre;
    const estadoAnterior = barbero?.estado_asistencia || 'descanso';

    try {
      if (nuevoEstado === 'disponible' && nombreBarbero) {
        const corteActivo = this.turnosService
          .turnos()
          .find(
            t => this.mismoBarbero(t.barbero, nombreBarbero) && t.estado === 'in_progress'
          );
        if (corteActivo) {
          await this.turnosService.actualizarTurno(corteActivo.id, { estado: 'finished' });
          this.toastService.show(
            `Corte de ${corteActivo.cliente} movido a 'Terminado'`
          );
        }
      }

      const payload: any = { estado_asistencia: nuevoEstado };
      if (nuevoEstado === 'disponible') {
        payload.ultima_vez_disponible = new Date().toISOString();
      }

      await this.staffService.actualizarEmpleado(id, payload);
      this.toastService.show(
        `Estado de ${nombreBarbero?.split(' ')[0]} cambiado a ${nuevoEstado}`,
        'success'
      );
    } catch (error) {
      console.error('Fallo al cambiar estado:', error);
      this.toastService.show('Error de red. No se guardó el cambio.', 'error');

      if (selectRef) {
        selectRef.value = estadoAnterior;
      } else {
        this.staffService.cargarEmpleados();
      }
    } finally {
      this.selectElementAManejar = null;
    }
  }

  cancelarCambio() {
    if (this.selectElementAManejar) {
      this.selectElementAManejar.value = this.estadoOriginal;
      this.selectElementAManejar = null;
    }
    this.confirmConfig.update(c => ({ ...c, isOpen: false }));
  }
}