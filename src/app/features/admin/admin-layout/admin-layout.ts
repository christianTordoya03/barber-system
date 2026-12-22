import { Component, effect, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import { SupabaseService } from '../../../core/supabase/supabase';
import { PushNotificationService } from '../../../core/services/push-notification';
import { ModalConfirmComponent } from '../../../shared/ui/modal-confirm/modal-confirm';

@Component({
  selector: 'app-admin-layout',
  standalone: true,
  imports: [CommonModule, RouterModule, ModalConfirmComponent],
  templateUrl: './admin-layout.html',
})
export class AdminLayoutComponent implements OnInit {
  public supabase = inject(SupabaseService);
  public push = inject(PushNotificationService);
  private router = inject(Router);

  isMobileMenuOpen = signal<boolean>(false);
  pushListo = signal<boolean>(false);
  confirmConfig = signal({
    isOpen: false,
    title: '',
    message: '',
    type: 'danger' as 'danger' | 'info',
    confirmText: '',
    action: () => {},
  });
  esAdmin = signal<boolean>(false);

  constructor() {
    // Revalida el permiso/suscripción cuando el usuario vuelve a la app
    effect(() => {
      if (this.supabase.syncTick() > 0 && this.pushListo()) {
        this.push.sincronizarEstado();
      }
    });
  }

  async ngOnInit() {
    await this.supabase.obtenerBarbershopId();

    const rol = await this.supabase.obtenerRolActual();
    this.esAdmin.set(rol === 'admin');

    this.push
      .sincronizarEstado()
      .finally(() => this.pushListo.set(true));

    await this.limpiarCitasFantasmas();
  }

  async limpiarCitasFantasmas() {
    try {
      const bsId = await this.supabase.obtenerBarbershopId();
      if (!bsId) return;

      const hoy = new Date();
      const hoyStr = `${hoy.getFullYear()}-${(hoy.getMonth() + 1).toString().padStart(2, '0')}-${hoy.getDate().toString().padStart(2, '0')}`;

      const { data: turnosAtrasados, error: fetchError } = await this.supabase.client
        .from('turnos')
        .select('id, fecha, estado')
        .eq('barbershop_id', bsId)
        .in('estado', ['pending', 'pending_confirmation', 'in_progress']);

      if (fetchError || !turnosAtrasados) return;

      const turnosParaAnular = turnosAtrasados.filter(turno => {
        if (!turno.fecha) return false;
        const match = turno.fecha.match(/(\d{1,2})\/(\d{1,2})\/(\d{4})/);
        if (!match) return false;

        const dia = match[1].padStart(2, '0');
        const mes = match[2].padStart(2, '0');
        const anio = match[3];
        const fechaCitaFormatoIso = `${anio}-${mes}-${dia}`;

        return fechaCitaFormatoIso < hoyStr;
      });

      if (turnosParaAnular.length > 0) {
        const idsParaAnular = turnosParaAnular.map(t => t.id);

        await this.supabase.client
          .from('turnos')
          .update({ estado: 'annulled', notas: 'Anulado automáticamente por el sistema (No Show)' })
          .in('id', idsParaAnular);
      }
    } catch (error) {
      console.error('Error en el limpiador automático:', error);
    }
  }

  confirmarLogout() {
    this.isMobileMenuOpen.set(false);
    this.confirmConfig.set({
      isOpen: true,
      title: 'Cerrar Sesión',
      message: '¿Estás seguro de que deseas salir del panel de administración?',
      type: 'danger',
      confirmText: 'Sí, Salir',
      action: async () => {
        this.cerrarConfirmacion();
        await this.push.limpiarAlCerrarSesion();
        sessionStorage.clear();
        await this.supabase.client.auth.signOut();
        this.router.navigate(['/login']);
      },
    });
  }

  cerrarConfirmacion() {
    this.confirmConfig.update(c => ({ ...c, isOpen: false }));
  }
}