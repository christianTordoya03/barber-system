import { Component, inject, signal, computed, effect, OnInit } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { StaffService } from '../../../core/services/staff';
import { SupabaseService } from '../../../core/supabase/supabase';
import { ToastService } from '../../../core/services/toast';
import { ComisionesService } from '../../../core/services/comisiones';
import { ModalConfirmComponent } from '../../../shared/ui/modal-confirm/modal-confirm';
import { TrabajoPortafolio } from '../../../core/models/marina';

@Component({
  selector: 'app-barbero-perfil',
  standalone: true,
  imports: [CommonModule, FormsModule, ModalConfirmComponent],
  templateUrl: './perfil.html',
})
export class BarberoPerfilComponent implements OnInit {
  private staffService = inject(StaffService);
  private supabase = inject(SupabaseService);
  private toast = inject(ToastService);
  private comisionesService = inject(ComisionesService);

  avatarUrl = signal<string | null>(null);
  nombre = signal<string>('Cargando...');
  empleadoId = signal<number | null>(null);
  bio = signal<string>('');

  portafolio = signal<TrabajoPortafolio[]>([]);
  isUploadingPortafolio = signal<boolean>(false);

  misComisiones = computed(() => {
    const id = this.empleadoId();
    if (!id) return [];
    return this.comisionesService
      .comisiones()
      .filter(c => Number(c.empleado_id) === Number(id) && c.estado !== 'anulado');
  });

  totalComisionesAcumuladas = computed(() =>
    this.misComisiones().reduce((acc, curr) => acc + Number(curr.monto), 0)
  );

  isBioModalOpen = signal<boolean>(false);
  tempBio = signal<string>('');
  isPhotoModalOpen = signal<boolean>(false);
  isTrabajoModalOpen = signal<boolean>(false);
  trabajoSeleccionado = signal<TrabajoPortafolio | null>(null);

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
      const lista = this.staffService.empleados();
      if (email && lista.length > 0) {
        const emp = lista.find(e => (e.email || '').trim().toLowerCase() === email);
        if (emp?.id !== undefined) {
          const cambioId = this.empleadoId() !== emp.id;
          this.empleadoId.set(emp.id);
          this.nombre.set(emp.nombre);
          this.avatarUrl.set(emp.avatar_url || null);
          this.bio.set(emp.bio || '');
          if (cambioId) {
            this.cargarPortafolio(emp.id);
          }
        }
      }
    });

    effect(() => {
      if (this.supabase.syncTick() > 0) {
        const id = this.empleadoId();
        if (id) {
          this.cargarPortafolio(id);
        } else {
          this.cargarPerfilInicial();
        }
      }
    });
  }

  async ngOnInit() {
    await this.cargarPerfilInicial();
  }

  private async cargarPerfilInicial() {
    try {
      const { data: { session } } = await this.supabase.client.auth.getSession();
      const email = session?.user?.email?.trim().toLowerCase();
      if (!email) return;

      const empLocal = this.staffService
        .empleados()
        .find(e => (e.email || '').trim().toLowerCase() === email);

      const emp =
        empLocal ||
        (
          await this.supabase.client
            .from('empleados')
            .select('*')
            .ilike('email', email)
            .maybeSingle()
        ).data;

      if (emp?.id !== undefined) {
        this.empleadoId.set(emp.id);
        this.nombre.set(emp.nombre);
        this.avatarUrl.set(emp.avatar_url || null);
        this.bio.set(emp.bio || '');
        this.cargarPortafolio(emp.id);
      }
    } catch (e) {
      console.error('Error cargando perfil del barbero:', e);
    }
  }

  async cargarPortafolio(id: number) {
    try {
      const trabajos = (await this.staffService.obtenerPortafolio(id)) as TrabajoPortafolio[];
      this.portafolio.set(trabajos);
    } catch (e) {
      console.error('Error cargando portafolio:', e);
    }
  }

  private getVideoDuration(file: File): Promise<number> {
    return new Promise(resolve => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.playsInline = true;
      video.muted = true;
      const timeout = setTimeout(() => resolve(0), 2500);
      video.onloadedmetadata = () => {
        clearTimeout(timeout);
        window.URL.revokeObjectURL(video.src);
        resolve(video.duration);
      };
      video.onerror = () => resolve(0);
      video.src = URL.createObjectURL(file);
      video.load();
    });
  }

  isVideo(url: string | undefined): boolean {
    if (!url) return false;
    return url.toLowerCase().match(/\.(mp4|webm|mov|quicktime)(\?.*)?$/i) !== null;
  }

  async onPortafolioSelected(event: any) {
    const file = event.target.files?.[0];
    if (!file || !this.empleadoId()) return;

    const maxSize = 15 * 1024 * 1024;
    if (file.size > maxSize) {
      this.toast.show('El archivo supera el límite de 15MB.', 'error');
      event.target.value = '';
      return;
    }

    if (file.type.startsWith('video/') || this.isVideo(file.name)) {
      const duracion = await this.getVideoDuration(file);
      if (duracion > 10.5) {
        this.toast.show('El video es muy largo. Máximo 10 segundos.', 'error');
        event.target.value = '';
        return;
      }
    }

    this.isUploadingPortafolio.set(true);
    try {
      const url = await this.staffService.subirFotoPortafolio(file);
      if (!url) {
        this.toast.show('Error al subir archivo. Verifica tu conexión.', 'error');
        return;
      }

      const fechaActual = new Date().toLocaleDateString('es-PE', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
      });
      const nuevo = await this.staffService.agregarTrabajoPortafolio({
        empleado_id: this.empleadoId()!,
        url_imagen: url,
        fecha: fechaActual,
      });

      if (nuevo) {
        this.portafolio.update(p => [nuevo as TrabajoPortafolio, ...p]);
        this.toast.show('¡Trabajo subido al portafolio!', 'success');
      } else {
        this.toast.show('No se pudo guardar el trabajo en el portafolio.', 'error');
      }
    } catch (error) {
      console.error('Error subiendo trabajo al portafolio:', error);
      this.toast.show('Error de conexión al subir el trabajo.', 'error');
    } finally {
      this.isUploadingPortafolio.set(false);
      event.target.value = '';
    }
  }

  verTrabajo(trabajo: TrabajoPortafolio) {
    this.trabajoSeleccionado.set(trabajo);
    this.isTrabajoModalOpen.set(true);
  }

  confirmarEliminarDirecto(trabajo: TrabajoPortafolio) {
    this.trabajoSeleccionado.set(trabajo);
    this.confirmConfig.set({
      isOpen: true,
      title: 'Eliminar Trabajo',
      message: '¿Eliminar del portafolio?',
      type: 'danger',
      confirmText: 'Eliminar',
      action: async () => {
        const t = this.trabajoSeleccionado();
        if (!t) return;
        try {
          await this.staffService.eliminarTrabajoPortafolio(t.id, t.url_imagen);
          this.portafolio.update(p => p.filter(item => item.id !== t.id));
          this.toast.show('Trabajo eliminado', 'success');
          this.isTrabajoModalOpen.set(false);
        } catch (error) {
          this.toast.show('Error al eliminar el trabajo. Verifica tu conexión.', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }

  confirmarEliminarTrabajo() {
    this.confirmarEliminarDirecto(this.trabajoSeleccionado()!);
  }

  async onFileSelected(event: any) {
    const file = event.target.files?.[0];
    if (!file || !this.empleadoId()) return;

    try {
      const url = await this.staffService.subirAvatar(file);
      if (!url) {
        this.toast.show('Error al subir la imagen.', 'error');
        return;
      }
      await this.staffService.actualizarEmpleado(this.empleadoId()!, { avatar_url: url });
      this.avatarUrl.set(url);
      this.toast.show('¡Imagen actualizada!', 'success');
    } catch (error) {
      this.toast.show('Error de conexión al actualizar la imagen.', 'error');
    } finally {
      event.target.value = '';
    }
  }

  abrirFoto() {
    if (this.avatarUrl()) {
      this.isPhotoModalOpen.set(true);
    } else {
      document.querySelector<HTMLInputElement>('#avatarInput')?.click();
    }
  }

  cerrarFoto() {
    this.isPhotoModalOpen.set(false);
  }

  abrirModalBio() {
    this.tempBio.set(this.bio());
    this.isBioModalOpen.set(true);
  }

  async guardarBio() {
    const id = this.empleadoId();
    if (!id) return;

    try {
      await this.staffService.actualizarEmpleado(id, { bio: this.tempBio() });
      this.bio.set(this.tempBio());
      this.isBioModalOpen.set(false);
      this.toast.show('Descripción actualizada', 'success');
    } catch (error) {
      this.toast.show('Error al guardar descripción. Verifica tu conexión.', 'error');
    }
  }

  confirmarEliminarBio() {
    this.confirmConfig.set({
      isOpen: true,
      title: 'Eliminar Descripción',
      message: '¿Borrar descripción?',
      type: 'danger',
      confirmText: 'Eliminar',
      action: async () => {
        const id = this.empleadoId();
        if (!id) return;
        try {
          await this.staffService.actualizarEmpleado(id, { bio: null });
          this.bio.set('');
          this.toast.show('Descripción borrada', 'success');
        } catch (error) {
          this.toast.show('Error al borrar descripción. Verifica tu conexión.', 'error');
        } finally {
          this.cerrarConfirmacion();
        }
      },
    });
  }

  cerrarConfirmacion() {
    this.confirmConfig.update(c => ({ ...c, isOpen: false }));
  }
}