import { Component, signal, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormBuilder, ReactiveFormsModule, Validators } from '@angular/forms';
import { createClient } from '@supabase/supabase-js';
import { ModalConfirmComponent } from '../../../shared/ui/modal-confirm/modal-confirm';
import { ToastService } from '../../../core/services/toast';
import { StaffService } from '../../../core/services/staff';
import { GastosService } from '../../../core/services/gastos';
import { SupabaseService } from '../../../core/supabase/supabase';
import { Empleado } from '../../../core/models/marina';
import { environment } from '../../../../environments/environment';

@Component({
  selector: 'app-staff',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, ModalConfirmComponent],
  templateUrl: './staff.html',
})
export class StaffComponent {
  private fb = inject(FormBuilder);
  private toastService = inject(ToastService);
  private staffService = inject(StaffService);
  private gastosService = inject(GastosService);
  private supabase = inject(SupabaseService);

  miembrosStaff = this.staffService.empleados;

  isModalOpen = signal<boolean>(false);
  isEditing = signal<boolean>(false);
  miembroActualId = signal<number | null>(null);

  isHistorialModalOpen = signal<boolean>(false);
  nombreEmpleadoHistorial = signal<string>('');
  pagosDelEmpleado = signal<any[]>([]);

  avatarFile = signal<File | null>(null);
  avatarPreview = signal<string | null>(null);
  isUploading = signal<boolean>(false);

  private procesandoToggle = false;

  confirmConfig = signal({
    isOpen: false,
    title: '',
    message: '',
    type: 'danger' as 'danger' | 'info',
    confirmText: '',
    action: () => {},
  });

  staffForm = this.fb.nonNullable.group({
    nombre: ['', Validators.required],
    email: ['', [Validators.required, Validators.email]],
    telefono: [''],
    rol: ['barbero', Validators.required],
    comision: [50, [Validators.required, Validators.min(0), Validators.max(100)]],
    password: [''],
  });

  constructor() {
    this.staffForm.get('rol')?.valueChanges.subscribe(rol => {
      const comisionCtrl = this.staffForm.get('comision');
      if (rol === 'admin' || rol === 'recepcion') {
        comisionCtrl?.disable();
        comisionCtrl?.setValue(0);
      } else {
        comisionCtrl?.enable();
        if (comisionCtrl?.value === 0) comisionCtrl?.setValue(50);
      }
    });
  }

  onFileSelected(event: any) {
    const file = event.target.files?.[0];
    if (file) {
      this.avatarFile.set(file);
      const reader = new FileReader();
      reader.onload = (e: any) => this.avatarPreview.set(e.target.result);
      reader.readAsDataURL(file);
    }
  }

  abrirHistorialPagos(empleado: Empleado) {
    this.nombreEmpleadoHistorial.set(empleado.nombre);
    const historial = this.gastosService
      .gastos()
      .filter(g => Number(g.empleado_id) === Number(empleado.id) && g.estado !== 'anulado');
    this.pagosDelEmpleado.set(historial);
    this.isHistorialModalOpen.set(true);
  }

  abrirModalAgregar() {
    this.isEditing.set(false);
    this.miembroActualId.set(null);
    this.avatarFile.set(null);
    this.avatarPreview.set(null);

    this.staffForm.reset({
      nombre: '',
      email: '',
      telefono: '',
      rol: 'barbero',
      comision: 50,
      password: '',
    });
    this.staffForm.get('password')?.setValidators([Validators.required, Validators.minLength(6)]);
    this.staffForm.get('password')?.updateValueAndValidity();

    this.staffForm.get('comision')?.enable();
    this.isModalOpen.set(true);
  }

  abrirModalEditar(miembro: Empleado) {
    this.isEditing.set(true);
    this.miembroActualId.set(miembro.id!);
    this.avatarFile.set(null);
    this.avatarPreview.set(miembro.avatar_url || null);

    this.staffForm.get('password')?.clearValidators();
    this.staffForm.get('password')?.updateValueAndValidity();

    this.staffForm.patchValue({
      nombre: miembro.nombre,
      email: miembro.email,
      telefono: miembro.telefono || '',
      rol: miembro.rol,
      comision: miembro.comision || 0,
      password: '',
    });

    if (miembro.rol === 'admin' || miembro.rol === 'recepcion') {
      this.staffForm.get('comision')?.disable();
    } else {
      this.staffForm.get('comision')?.enable();
    }

    this.isModalOpen.set(true);
  }

  cerrarModal() {
    this.isModalOpen.set(false);
    this.isUploading.set(false);
  }

  async guardarMiembro() {
    if (this.isUploading()) return;
    if (this.staffForm.invalid) {
      this.staffForm.markAllAsTouched();
      return;
    }

    if (!navigator.onLine) {
      this.toastService.show('Sin conexión a internet. No se guardaron los cambios.', 'error');
      return;
    }

    this.isUploading.set(true);

    try {
      const formValues = this.staffForm.getRawValue() as any;
      const nombreLimpio = (formValues.nombre || '').trim();
      const emailLimpio = (formValues.email || '').trim().toLowerCase();
      const telefonoLimpio = (formValues.telefono || '').trim();

      let finalAvatarUrl = this.avatarPreview();

      if (this.avatarFile()) {
        const uploadedUrl = await this.staffService.subirAvatar(this.avatarFile()!);
        if (!uploadedUrl) {
          this.toastService.show('No se pudo subir la imagen. Verifica tu conexión.', 'error');
          return;
        }
        finalAvatarUrl = uploadedUrl;
      }

      const dataAguardar = {
        nombre: nombreLimpio,
        email: emailLimpio,
        telefono: telefonoLimpio,
        rol: formValues.rol,
        comision:
          formValues.rol === 'admin' || formValues.rol === 'recepcion'
            ? null
            : formValues.comision,
        avatar_url: finalAvatarUrl,
      };

      if (this.isEditing()) {
        const id = this.miembroActualId();
        if (id) {
          await this.staffService.actualizarEmpleado(id, dataAguardar);
          this.toastService.show('Personal actualizado correctamente', 'success');
        }
      } else {
        // Cliente efímero sin persistencia: evita sobrescribir la sesión activa del admin
        const authSignupClient = createClient(
          environment.supabaseUrl,
          environment.supabaseKey,
          {
            auth: {
              persistSession: false,
              autoRefreshToken: false,
              detectSessionInUrl: false,
            },
          }
        );

        const { error } = await authSignupClient.auth.signUp({
          email: emailLimpio,
          password: formValues.password,
          options: {
            data: { full_name: nombreLimpio, telefono: telefonoLimpio },
          },
        });

        if (error) {
          this.toastService.show('Error al registrar credenciales: ' + error.message, 'error');
          return;
        }

        const nuevo: Empleado = { id: Date.now(), ...dataAguardar, activo: true };
        await this.staffService.agregarEmpleado(nuevo);
        this.toastService.show(`Registrado. Clave: ${formValues.password}`, 'success');
      }

      this.cerrarModal();
    } catch (error: any) {
      console.error('Error guardando personal:', error);
      if (error?.message === 'OFFLINE' || error?.message === 'TIMEOUT') {
        this.toastService.show(
          'Microcorte de internet. Verifica tu conexión e intenta de nuevo.',
          'error'
        );
      } else {
        this.toastService.show(
          error?.message || 'Error al guardar el personal en la base de datos.',
          'error'
        );
      }
    } finally {
      this.isUploading.set(false);
    }
  }

  toggleEstadoMiembro(id: number, nombre: string, estadoActual: boolean) {
    const accion = estadoActual ? 'desactivar' : 'reactivar';
    this.confirmConfig.set({
      isOpen: true,
      title: estadoActual ? 'Desactivar Acceso' : 'Reactivar Acceso',
      message: `¿Es seguro de ${accion} el acceso de "${nombre}"?`,
      type: estadoActual ? 'danger' : 'info',
      confirmText: estadoActual ? 'Desactivar' : 'Reactivar',
      action: async () => {
        if (this.procesandoToggle) return;
        this.procesandoToggle = true;

        try {
          await this.staffService.actualizarEmpleado(id, { activo: !estadoActual });
          this.toastService.show(
            `Personal ${estadoActual ? 'desactivado' : 'reactivado'} correctamente`,
            'success'
          );
        } catch (error) {
          console.error('Error cambiando estado de empleado:', error);
          this.toastService.show('Error de conexión. No se cambió el estado.', 'error');
        } finally {
          this.procesandoToggle = false;
          this.cerrarConfirmacion();
        }
      },
    });
  }

  cerrarConfirmacion() {
    this.confirmConfig.update(c => ({ ...c, isOpen: false }));
  }
}