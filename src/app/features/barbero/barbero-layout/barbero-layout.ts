import { Component, effect, inject, signal, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule, Router } from '@angular/router';
import { SupabaseService } from '../../../core/supabase/supabase';
import { StaffService } from '../../../core/services/staff';
import { ModalConfirmComponent } from '../../../shared/ui/modal-confirm/modal-confirm';

@Component({
  selector: 'app-barbero-layout',
  standalone: true,
  imports: [CommonModule, RouterModule, ModalConfirmComponent],
  templateUrl: './barbero-layout.html',
})
export class BarberoLayoutComponent implements OnInit {
  public supabase = inject(SupabaseService);
  private router = inject(Router);
  private staffService = inject(StaffService);

  nombreBarbero = signal<string>('Barbero');
  confirmConfig = signal({
    isOpen: false,
    title: '',
    message: '',
    type: 'danger' as 'danger' | 'info',
    confirmText: '',
    action: () => {},
  });

  constructor() {
    effect(() => {
      const email = this.supabase.session()?.user?.email?.trim().toLowerCase();
      if (!email) return;

      const emp = this.staffService
        .empleados()
        .find(e => (e.email || '').trim().toLowerCase() === email);
      if (emp?.nombre) {
        this.nombreBarbero.set(emp.nombre);
      }
    });
  }

  async ngOnInit() {
    try {
      const { data: { session } } = await this.supabase.client.auth.getSession();
      const email = session?.user?.email?.trim().toLowerCase();
      if (!email) return;

      const empLocal = this.staffService
        .empleados()
        .find(e => (e.email || '').trim().toLowerCase() === email);

      if (empLocal?.nombre) {
        this.nombreBarbero.set(empLocal.nombre);
        return;
      }

      const { data: emp } = await this.supabase.client
        .from('empleados')
        .select('nombre')
        .ilike('email', email)
        .maybeSingle();

      if (emp?.nombre) {
        this.nombreBarbero.set(emp.nombre);
      }
    } catch (e) {
      console.error('Error cargando layout de barbero:', e);
    }
  }

  confirmarLogout() {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Cerrar Sesión',
      message: '¿Estás seguro de que deseas salir de tu cuenta?',
      type: 'danger',
      confirmText: 'Sí, Salir',
      action: async () => {
        this.cerrarConfirmacion();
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